import {
  ModelFamily,
  ModelQuotaInfo,
  QuotaGroup,
  QuotaWindow,
} from '../types';
import { ThresholdOptions, evaluateGroupWindows } from './quotaNormalizer';

export interface OfficialSummaryPool {
  groupId: string;
  groupName: string;
  description?: string;
  quotaWindows: QuotaWindow[];
}

function isArgonModel(model: ModelQuotaInfo): boolean {
  return /(?:gemini[-\s]+(?:4[-\s]+)?argon|model_placeholder_m41[789])/i.test(
    `${model.modelId} ${model.label}`,
  );
}

function isGeminiModel(model: ModelQuotaInfo): boolean {
  if (
    model.family === 'gemini-4' ||
    model.family === 'gemini-3.8' ||
    model.family === 'gemini-3.5' ||
    model.family === 'gemini-specialized'
  ) {
    return true;
  }
  const text = `${model.modelProvider ?? ''} ${model.apiProvider ?? ''} ${model.modelId} ${model.label}`.toLowerCase();
  return text.includes('gemini') || text.includes('google');
}

function isThirdPartyModel(model: ModelQuotaInfo): boolean {
  if (model.family === 'claude' || model.family === 'openai') {
    return true;
  }
  const text = `${model.modelProvider ?? ''} ${model.apiProvider ?? ''} ${model.modelId} ${model.label}`.toLowerCase();
  return (
    text.includes('claude') ||
    text.includes('anthropic') ||
    text.includes('openai') ||
    text.includes('gpt')
  );
}

function inferPoolFamily(poolId: string, poolName: string, models: ModelQuotaInfo[]): ModelFamily {
  const text = `${poolId} ${poolName}`.toLowerCase();
  if (/argon|gemini/.test(text)) {
    return models[0]?.family ?? 'gemini-4';
  }
  if (/claude|anthropic|3p/.test(text)) {
    return 'claude';
  }
  if (/openai|gpt/.test(text)) {
    return 'openai';
  }
  return models[0]?.family ?? 'other';
}

function mergeWindowsFromModels(models: ModelQuotaInfo[]): QuotaWindow[] {
  const byKey = new Map<string, QuotaWindow>();
  for (const model of models) {
    for (const win of model.quotaWindows ?? []) {
      const key =
        win.windowKind !== 'other'
          ? win.windowKind
          : `${win.windowId}::${win.windowName}`.toLowerCase();
      const existing = byKey.get(key);
      if (!existing || win.remainingPercentage < existing.remainingPercentage) {
        byKey.set(key, win);
      }
    }
  }
  return Array.from(byKey.values());
}

function matchesSummaryPool(
  model: ModelQuotaInfo,
  pool: OfficialSummaryPool,
  hasArgonPool: boolean,
): boolean {
  const isArgonPool = /argon/i.test(`${pool.groupId} ${pool.groupName}`);
  if (isArgonPool) {
    return isArgonModel(model);
  }
  if (hasArgonPool && isArgonModel(model)) {
    return false;
  }

  if (
    model.quotaGroupId &&
    pool.groupId.toLowerCase().includes(model.quotaGroupId.toLowerCase())
  ) {
    return true;
  }

  const poolText = `${pool.groupId} ${pool.groupName} ${pool.description ?? ''}`.toLowerCase();
  if (poolText.includes('gemini') || poolText.includes('google')) {
    return isGeminiModel(model);
  }
  if (
    poolText.includes('claude') ||
    poolText.includes('gpt') ||
    poolText.includes('openai') ||
    poolText.includes('anthropic') ||
    poolText.includes('3p') ||
    poolText.includes('third')
  ) {
    return isThirdPartyModel(model);
  }

  return (
    Boolean(model.quotaGroupName) &&
    model.quotaGroupName!.toLowerCase() === pool.groupName.toLowerCase()
  );
}

function buildFallbackProviderGroups(
  models: ModelQuotaInfo[],
  thresholds: ThresholdOptions,
  customGroupNames: Record<string, string>,
): QuotaGroup[] {
  const bucketMap = new Map<
    string,
    {
      groupId: string;
      groupName: string;
      family: ModelFamily;
      providerGroup?: string;
      models: ModelQuotaInfo[];
    }
  >();

  for (const model of models) {
    let groupId: string;
    let defaultName: string;
    let providerGroup: string | undefined;

    if (model.quotaGroupId || model.quotaGroupName) {
      const slug = (model.quotaGroupId || model.quotaGroupName!)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-');
      groupId = `official:${slug}`;
      defaultName = model.quotaGroupName || model.quotaGroupId!;
    } else if (isArgonModel(model)) {
      groupId = 'official:gemini-4-argon';
      defaultName = 'Gemini 4 Argon';
      providerGroup = 'gemini-argon';
    } else if (isGeminiModel(model)) {
      groupId = 'provider:gemini-models';
      defaultName = 'Gemini Models';
      providerGroup = 'gemini';
    } else if (isThirdPartyModel(model)) {
      groupId = 'provider:claude-gpt-models';
      defaultName = 'Claude & GPT Models';
      providerGroup = 'claude-gpt';
    } else {
      groupId = `family:${model.family}`;
      defaultName = 'Other Models';
      providerGroup = model.family;
    }

    const groupName = customGroupNames[groupId] || defaultName;
    let bucket = bucketMap.get(groupId);
    if (!bucket) {
      bucket = {
        groupId,
        groupName,
        family: inferPoolFamily(groupId, groupName, [model]),
        providerGroup,
        models: [],
      };
      bucketMap.set(groupId, bucket);
    }
    bucket.models.push(model);
  }

  return Array.from(bucketMap.values()).map((bucket) => {
    const windows = mergeWindowsFromModels(bucket.models);
    const fallbackPct = Math.min(...bucket.models.map((m) => m.remainingPercentage));
    const evalResult = evaluateGroupWindows(windows, fallbackPct, thresholds);

    return {
      groupId: bucket.groupId,
      groupName: bucket.groupName,
      family: bucket.family,
      models: bucket.models,
      quotaWindows: evalResult.orderedWindows,
      fiveHourWindow: evalResult.fiveHourWindow,
      weeklyWindow: evalResult.weeklyWindow,
      bottleneck: evalResult.bottleneck,
      weeklyLocked: evalResult.weeklyLocked,
      providerGroup: bucket.providerGroup,
      remainingPercentage: evalResult.effectivePercentage,
      resetTimeIso: evalResult.primaryWindow?.resetTimeIso ?? bucket.models[0]?.resetTimeIso ?? null,
      resetTimeDisplay:
        evalResult.primaryWindow?.resetTimeDisplay ?? bucket.models[0]?.resetTimeDisplay ?? '—',
      timeUntilResetFormatted:
        evalResult.primaryWindow?.timeUntilResetFormatted ??
        bucket.models[0]?.timeUntilResetFormatted ??
        '—',
      isExhausted: evalResult.isExhausted,
      healthLevel: evalResult.healthLevel,
    };
  });
}

/**
 * Resolves QuotaGroups aligned with Official Antigravity Quota Pools:
 * 1. Official `quota_summary` pools (Gemini Models, Gemini 4 Argon, Claude & GPT / 3P) with 5h + Weekly windows.
 * 2. Provider-level pools fallback when `quota_summary` is absent.
 */
export function resolveQuotaGroups(
  models: ModelQuotaInfo[],
  thresholds: ThresholdOptions,
  customGroupNames: Record<string, string> = {},
  officialSummaryPools: OfficialSummaryPool[] = [],
): QuotaGroup[] {
  if (officialSummaryPools.length > 0) {
    const hasArgonPool = officialSummaryPools.some((p) =>
      /argon/i.test(`${p.groupId} ${p.groupName}`),
    );
    const assigned = new Set<string>();
    const resolvedOfficial: QuotaGroup[] = [];

    for (const pool of officialSummaryPools) {
      const matchedModels = models.filter((m) => matchesSummaryPool(m, pool, hasArgonPool));
      for (const m of matchedModels) {
        assigned.add(m.modelId);
      }

      // Include official pools that either have matched models OR have valid quota windows (e.g. Argon weekly)
      if (matchedModels.length === 0 && pool.quotaWindows.length === 0) {
        continue;
      }

      // Backfill missing resetTime on summary windows (e.g. 3p-5h) from matched models' windows
      const modelWindows = mergeWindowsFromModels(matchedModels);
      const enrichedWindows = pool.quotaWindows.map((win) => {
        if (win.resetTimeValid) {
          return win;
        }
        const donor =
          modelWindows.find((mw) => mw.windowKind === win.windowKind && mw.resetTimeValid) ??
          (win.windowKind === 'fiveHour'
            ? modelWindows.find((mw) => mw.resetTimeValid && mw.timeUntilResetMs <= 6 * 3_600_000)
            : undefined);
        if (!donor) {
          return win;
        }
        return {
          ...win,
          resetTimeIso: donor.resetTimeIso,
          timeUntilResetMs: donor.timeUntilResetMs,
          timeUntilResetFormatted: donor.timeUntilResetFormatted,
          resetTimeDisplay: donor.resetTimeDisplay,
          resetTimeValid: true,
        };
      });

      const fallbackPct =
        matchedModels.length > 0
          ? Math.min(...matchedModels.map((m) => m.remainingPercentage))
          : 100;
      const evalResult = evaluateGroupWindows(enrichedWindows, fallbackPct, thresholds);

      resolvedOfficial.push({
        groupId: pool.groupId,
        groupName: customGroupNames[pool.groupId] || pool.groupName,
        description: pool.description,
        family: inferPoolFamily(pool.groupId, pool.groupName, matchedModels),
        models: matchedModels,
        quotaWindows: evalResult.orderedWindows,
        fiveHourWindow: evalResult.fiveHourWindow,
        weeklyWindow: evalResult.weeklyWindow,
        bottleneck: evalResult.bottleneck,
        weeklyLocked: evalResult.weeklyLocked,
        remainingPercentage: evalResult.effectivePercentage,
        resetTimeIso: evalResult.primaryWindow?.resetTimeIso ?? null,
        resetTimeDisplay: evalResult.primaryWindow?.resetTimeDisplay ?? '—',
        timeUntilResetFormatted: evalResult.primaryWindow?.timeUntilResetFormatted ?? '—',
        isExhausted: evalResult.isExhausted,
        healthLevel: evalResult.healthLevel,
      });
    }

    const unassigned = models.filter((m) => !assigned.has(m.modelId));
    const fallbackGroups =
      unassigned.length > 0
        ? buildFallbackProviderGroups(unassigned, thresholds, customGroupNames)
        : [];

    return [...resolvedOfficial, ...fallbackGroups];
  }

  return buildFallbackProviderGroups(models, thresholds, customGroupNames);
}
