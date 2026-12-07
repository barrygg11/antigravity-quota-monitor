import * as fs from 'fs';
import * as path from 'path';
import {
  MonitorConfig,
  QuotaSnapshot,
  QuotaWindow,
  SanitizedDiagnostics,
  UserModelPreferences,
} from '../types';
import { ModelRegistry, RawApiCatalogResponse } from '../registry';
import {
  RawModelQuotaInput,
  normalizeModelQuota,
  normalizeQuotaWindow,
} from '../normalizer/quotaNormalizer';
import { OfficialSummaryPool, resolveQuotaGroups } from '../normalizer/groupResolver';
import { resolveAccountPlan } from '../normalizer/planResolver';
import { fetchAgyCliQuotaSummary } from './agyCliUsageProvider';

export const CLOUDCODE_ENDPOINTS = [
  'https://daily-cloudcode-pa.googleapis.com',
  'https://cloudcode-pa.googleapis.com',
] as const;

export class CloudCodeAuthError extends Error {
  constructor(
    message: string,
    readonly status: number = 401,
  ) {
    super(message);
    this.name = 'CloudCodeAuthError';
  }
}

export interface CloudCodeAuthToken {
  accessToken: string;
  email: string;
  projectId?: string;
  baseUrl?: string;
}

interface LoadCodeAssistTier {
  id?: string;
  name?: string;
  description?: string;
  isDefault?: boolean;
  availableCredits?: Array<{
    creditType?: string;
    creditAmount?: string | number;
  }>;
}

interface LoadCodeAssistResponse {
  currentTier?: LoadCodeAssistTier;
  paidTier?: LoadCodeAssistTier;
  allowedTiers?: LoadCodeAssistTier[];
  cloudaicompanionProject?: string | { id?: string };
}

interface OnboardUserResponse {
  name?: string;
  done?: boolean;
  response?: {
    cloudaicompanionProject?: string | { id?: string };
  };
}

type UnknownRecord = Record<string, unknown>;

interface RawAuthorizedModelInfo {
  displayName?: string;
  model?: string;
  disabled?: boolean;
  isInternal?: boolean;
  quotaInfo?: UnknownRecord;
  quotaBuckets?: unknown;
  quotaBucket?: unknown;
  quotaWindows?: unknown;
  quotaLimits?: unknown;
  quotaInfos?: unknown;
  quotaGroup?: unknown;
  quotaGroupId?: string;
  quotaGroupName?: string;
  quotaPool?: unknown;
  quotaPoolId?: string;
  quotaPoolName?: string;
  modelProvider?: string;
  apiProvider?: string;
  supportsImages?: boolean;
  supportsVideo?: boolean;
  supportsThinking?: boolean;
  maxTokens?: number;
  maxOutputTokens?: number;
  recommended?: boolean;
  tagTitle?: string;
  supportedMimeTypes?: Record<string, boolean>;
}

export interface CloudCodeAvailableModelsResponse extends RawApiCatalogResponse {
  models?: Record<string, RawAuthorizedModelInfo>;
  quota_summary?: unknown;
  quotaSummary?: unknown;
}

interface ResolvedProjectMetadata {
  projectId?: string;
  tierId?: string;
  tierName?: string;
  tierDescription?: string;
  isPaid: boolean;
  availableAICredits?: number;
}

let cachedIdeVersion: string | null = null;

const MIN_ANTIGRAVITY_IDE_VERSION = '2.38.0';

function compareSemver(a: string, b: string): number {
  const pa = a.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i += 1) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) {
      return (pa[i] ?? 0) - (pb[i] ?? 0);
    }
  }
  return 0;
}

function resolveHostIdeVersion(): string {
  if (cachedIdeVersion) {
    return cachedIdeVersion;
  }
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  if (resourcesPath) {
    try {
      const raw = fs.readFileSync(path.join(resourcesPath, 'app', 'product.json'), 'utf8');
      const parsed = JSON.parse(raw) as { ideVersion?: unknown; version?: unknown };
      const ver =
        typeof parsed.ideVersion === 'string' && parsed.ideVersion.trim()
          ? parsed.ideVersion.trim()
          : typeof parsed.version === 'string' && parsed.version.trim()
            ? parsed.version.trim()
            : null;
      if (ver && compareSemver(ver, MIN_ANTIGRAVITY_IDE_VERSION) >= 0) {
        cachedIdeVersion = ver;
        return ver;
      }
    } catch {
      // Fallback below
    }
  }
  // Ensure at least Antigravity 2.38.0 so Cloud Code API does not filter out newer Gemini 4 models
  cachedIdeVersion = MIN_ANTIGRAVITY_IDE_VERSION;
  return cachedIdeVersion;
}

function getPlatformTag(): string {
  const p = process.platform === 'win32' ? 'windows' : process.platform;
  const a = process.arch === 'x64' ? 'amd64' : process.arch;
  return `${p}/${a}`;
}

function getCloudCodePlatformEnum(): string {
  switch (getPlatformTag()) {
    case 'darwin/arm64':
      return 'DARWIN_ARM64';
    case 'darwin/amd64':
      return 'DARWIN_AMD64';
    case 'linux/amd64':
      return 'LINUX_AMD64';
    case 'linux/arm64':
      return 'LINUX_ARM64';
    case 'windows/amd64':
      return 'WINDOWS_AMD64';
    default:
      return 'PLATFORM_UNSPECIFIED';
  }
}

function getCloudCodeHeaders(accessToken: string): Record<string, string> {
  return {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
    // Match official Antigravity Hub 2.38.0 launcher User-Agent so retrieveUserQuotaSummary returns full weekly + 5h buckets
    'User-Agent': `antigravity/hub/${resolveHostIdeVersion()} ${getPlatformTag()}`,
  };
}

function getCloudCodeMetadata(duetProject?: string): Record<string, string> {
  const metadata: Record<string, string> = {
    ideName: 'antigravity',
    ideType: 'ANTIGRAVITY',
    ideVersion: resolveHostIdeVersion(),
    pluginVersion: '1.0.0',
    platform: getCloudCodePlatformEnum(),
    updateChannel: 'stable',
    pluginType: 'GEMINI',
  };
  if (duetProject?.trim()) {
    metadata.duetProject = duetProject.trim();
  }
  return metadata;
}

export class CloudCodeProvider {
  constructor(
    private readonly registry: ModelRegistry,
    private readonly onProjectIdResolved?: (email: string, projectId: string) => Promise<void>,
    private readonly onLog?: (msg: string) => void,
  ) {}

  async fetchSnapshot(
    token: CloudCodeAuthToken,
    config: MonitorConfig,
    preferences: UserModelPreferences,
  ): Promise<QuotaSnapshot> {
    const baseUrls = token.baseUrl ? [token.baseUrl] : [...CLOUDCODE_ENDPOINTS];
    let lastError = 'Unknown Cloud Code error';

    for (const baseUrl of baseUrls) {
      try {
        const projectInfo = await this.resolveProjectInfo(
          baseUrl,
          token.accessToken,
          token.projectId,
        );
        const projectId = token.projectId || projectInfo.projectId;
        if (projectId && projectId !== token.projectId && this.onProjectIdResolved) {
          void this.onProjectIdResolved(token.email, projectId);
        }

        const payload = projectId ? { project: projectId } : {};

        const [modelsRes, summaryData] = await Promise.all([
          fetch(`${baseUrl}/v1internal:fetchAvailableModels`, {
            method: 'POST',
            headers: getCloudCodeHeaders(token.accessToken),
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(12_000),
          }),
          this.tryFetchQuotaSummary(baseUrl, token.accessToken, projectId),
        ]);

        if (modelsRes.status === 401) {
          throw new CloudCodeAuthError('Google 授權已過期，請重新登入。', 401);
        }

        if (!modelsRes.ok) {
          const errText = await modelsRes.text().catch(() => '');
          lastError = `HTTP ${modelsRes.status}: ${errText.slice(0, 180)}`;
          if (modelsRes.status === 403) {
            break;
          }
          continue;
        }

        const data = (await modelsRes.json()) as CloudCodeAvailableModelsResponse;
        let mergedSummary = summaryData ?? data.quota_summary ?? data.quotaSummary;

        // If Cloud Code HTTP summary omits Gemini weekly bucket (e.g. consumer OAuth client restriction),
        // enrich from the official local `agy -p /usage --output-format json` report when compatible with this account.
        if (!hasGeminiWeeklyBucket(mergedSummary)) {
          const cliSummary = await fetchAgyCliQuotaSummary();
          if (cliSummary && hasGeminiWeeklyBucket(cliSummary)) {
            if (isAgySummaryCompatibleWithModels(cliSummary, data.models)) {
              mergedSummary = cliSummary;
              this.onLog?.(
                '[AgyCLI] Enriched official quota summary with Gemini 5-hour & Weekly reset windows.',
              );
            } else {
              this.onLog?.(
                '[AgyCLI] Skipped CLI weekly enrichment because local agy session differs from the selected OAuth account.',
              );
            }
          }
        }

        const snapshot = this.parseResponse(
          { ...data, quotaSummary: mergedSummary },
          token.email,
          config,
          preferences,
          new Date(),
          {
            ...projectInfo,
            projectId,
            endpointUsed: baseUrl,
          },
        );

        this.onLog?.(
          `[CloudCode] Synced (${baseUrl}, ideVersion=${resolveHostIdeVersion()}): tier=${snapshot.plan?.tierLabel} (${projectInfo.tierId ?? 'none'}), models=${snapshot.models.length} [${snapshot.models.map((m) => m.label).join(', ')}], groups=${snapshot.groups.length}`,
        );

        return snapshot;
      } catch (err) {
        if (err instanceof CloudCodeAuthError) {
          throw err;
        }
        lastError = err instanceof Error ? err.message : String(err);
      }
    }

    this.onLog?.(`[CloudCode] Sync failed: ${lastError}`);
    return this.errorSnapshot(token.email, `Cloud Code 請求失敗：${lastError}`);
  }

  private async tryFetchQuotaSummary(
    baseUrl: string,
    accessToken: string,
    projectId?: string,
  ): Promise<unknown> {
    try {
      const res = await fetch(`${baseUrl}/v1internal:retrieveUserQuotaSummary`, {
        method: 'POST',
        headers: getCloudCodeHeaders(accessToken),
        body: JSON.stringify(projectId ? { project: projectId } : {}),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        return undefined;
      }
      return await res.json();
    } catch {
      return undefined;
    }
  }

  private async resolveProjectInfo(
    baseUrl: string,
    accessToken: string,
    existingProjectId?: string,
  ): Promise<ResolvedProjectMetadata> {
    try {
      const body: Record<string, unknown> = {
        metadata: getCloudCodeMetadata(existingProjectId),
        mode: 'FULL_ELIGIBILITY_CHECK',
      };
      if (existingProjectId) {
        body.cloudaicompanionProject = existingProjectId;
      }

      const res = await fetch(`${baseUrl}/v1internal:loadCodeAssist`, {
        method: 'POST',
        headers: getCloudCodeHeaders(accessToken),
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      });

      if (res.status === 401) {
        throw new CloudCodeAuthError('Google 授權已過期，請重新登入。', 401);
      }
      if (!res.ok) {
        return { isPaid: false };
      }

      const data = (await res.json()) as LoadCodeAssistResponse;
      let projectId = extractProjectId(data.cloudaicompanionProject);
      const activeTier = data.paidTier ?? data.currentTier;
      const isPaid = Boolean(data.paidTier?.id);
      const tierId = activeTier?.id;
      const tierName = activeTier?.name;
      const tierDescription = activeTier?.description;
      const availableAICredits = sumGoogleOneCredits(data.paidTier ?? data.currentTier);

      if (!projectId) {
        const allowed = data.allowedTiers ?? [];
        const onboardTier =
          allowed.find((t) => t.isDefault && t.id)?.id ||
          allowed.find((t) => t.id)?.id ||
          tierId;
        if (onboardTier) {
          projectId = await this.tryOnboardUser(baseUrl, accessToken, onboardTier);
        }
      }

      return { projectId, tierId, tierName, tierDescription, isPaid, availableAICredits };
    } catch (err) {
      if (err instanceof CloudCodeAuthError) {
        throw err;
      }
      return { isPaid: false };
    }
  }

  private async tryOnboardUser(
    baseUrl: string,
    accessToken: string,
    tierId: string,
  ): Promise<string | undefined> {
    try {
      let res = await fetch(`${baseUrl}/v1internal:onboardUser`, {
        method: 'POST',
        headers: getCloudCodeHeaders(accessToken),
        body: JSON.stringify({
          tierId,
          metadata: getCloudCodeMetadata(),
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        return undefined;
      }
      let data = (await res.json()) as OnboardUserResponse;

      for (let attempt = 0; attempt < 6 && !data.done && data.name; attempt += 1) {
        await new Promise((r) => setTimeout(r, 500));
        res = await fetch(`${baseUrl}/v1internal/${data.name}`, {
          method: 'GET',
          headers: getCloudCodeHeaders(accessToken),
          signal: AbortSignal.timeout(10_000),
        });
        if (!res.ok) {
          break;
        }
        data = (await res.json()) as OnboardUserResponse;
      }

      return extractProjectId(data.response?.cloudaicompanionProject);
    } catch {
      return undefined;
    }
  }

  parseResponse(
    data: CloudCodeAvailableModelsResponse,
    accountEmail: string,
    config: MonitorConfig,
    preferences: UserModelPreferences,
    now: Date = new Date(),
    meta?: ResolvedProjectMetadata & { endpointUsed?: string },
  ): QuotaSnapshot {
    const orderedKeys = this.registry.resolveOrderedModelKeys(data);
    const modelMap = data.models ?? {};

    const allModels = orderedKeys.map((key) => {
      const info = modelMap[key]!;
      const buckets = extractQuotaBuckets(info);
      const groupMeta = extractGroupMetadata(info);

      const input: RawModelQuotaInput = {
        modelId: info.model || key,
        apiModelKey: key,
        label: info.displayName || key,
        remainingFraction: readNumber(info.quotaInfo, [
          'remainingFraction',
          'remaining_fraction',
          'fraction',
          'remaining',
        ]),
        resetTime: readString(info.quotaInfo, [
          'resetTime',
          'reset_time',
          'resetTimestamp',
          'reset_timestamp',
        ]),
        quotaWindows: buckets.map((b, idx) => ({
          windowId:
            readString(b, ['windowId', 'bucketId', 'quotaBucketId', 'id', 'key']) ||
            `bucket-${idx}`,
          windowName: readString(b, ['windowName', 'displayName', 'name', 'label']),
          remainingFraction: readNumber(b, [
            'remainingFraction',
            'remaining_fraction',
            'fraction',
            'remaining',
          ]),
          resetTime: readString(b, [
            'resetTime',
            'reset_time',
            'resetTimestamp',
            'reset_timestamp',
          ]),
          quotaBucketType: readStringOrNumber(b, [
            'quotaBucketType',
            'quota_bucket_type',
            'bucketType',
            'type',
          ]),
          source: 'official' as const,
        })),
        quotaGroupId: groupMeta.groupId,
        quotaGroupName: groupMeta.groupName,
        modelProvider: info.modelProvider,
        apiProvider: info.apiProvider,
        isRecommended: info.recommended,
        tagTitle: info.tagTitle,
        supportsImages: info.supportsImages,
        supportsVideo: info.supportsVideo,
        supportsThinking: info.supportsThinking,
        maxTokens: info.maxTokens,
        maxOutputTokens: info.maxOutputTokens,
        supportedMimeTypes: info.supportedMimeTypes,
      };

      return normalizeModelQuota(input, this.registry, now);
    });

    const visibleSet = new Set(preferences.visibleModels.map((m) => m.toLowerCase()));
    const models =
      visibleSet.size > 0
        ? allModels.filter(
            (m) =>
              visibleSet.has(m.modelId.toLowerCase()) ||
              (m.catalogId && visibleSet.has(m.catalogId.toLowerCase())),
          )
        : allModels;

    const thresholds = {
      warningThreshold: config.warningThreshold,
      criticalThreshold: config.criticalThreshold,
    };

    const summaryRaw = data.quotaSummary ?? data.quota_summary;
    const summaryPools = parseQuotaSummaryPools(summaryRaw, now);
    const groups = resolveQuotaGroups(models, thresholds, preferences.customGroupNames, summaryPools);

    const plan = resolveAccountPlan(
      {
        tierId: meta?.tierId,
        tierName: meta?.tierName,
        tierDescription: meta?.tierDescription,
        isPaid: meta?.isPaid,
        availableAICredits: meta?.availableAICredits,
        projectId: meta?.projectId,
      },
      groups,
    );

    const diagnostics: SanitizedDiagnostics = {
      capturedAtIso: now.toISOString(),
      source: 'authorized',
      endpointUsed: meta?.endpointUsed,
      rawTierId: meta?.tierId,
      rawTierName: meta?.tierName,
      resolvedTierKind: plan.tierKind,
      hasProjectId: Boolean(meta?.projectId),
      availableAICredits: meta?.availableAICredits,
      rawModelCount: Object.keys(modelMap).length,
      summaryGroupCount: summaryPools.length,
      groups: groups.map((g) => ({
        groupId: g.groupId,
        groupName: g.groupName,
        modelCount: g.models.length,
        bottleneck: g.bottleneck,
        windows: g.quotaWindows.map((w) => ({
          windowId: w.windowId,
          windowKind: w.windowKind,
          remainingPercentage: w.remainingPercentage,
          resetTimeIso: w.resetTimeIso,
          bucketType: w.quotaBucketType,
        })),
      })),
    };

    return {
      timestampIso: now.toISOString(),
      source: 'authorized',
      isConnected: true,
      plan,
      availableAICredits: meta?.availableAICredits,
      accountEmail,
      userInfo: {
        email: accountEmail,
        tier: plan.tierLabel,
      },
      models,
      allModels,
      groups,
      diagnostics,
    };
  }

  /**
   * Sends a minimal wake-up ping to a specific Antigravity model to trigger its 5-hour quota window.
   */
  async sendWakeupPing(
    token: CloudCodeAuthToken,
    modelKey: string,
    promptText: string = 'hi',
  ): Promise<{ ok: boolean; durationMs: number; reply: string }> {
    const started = Date.now();
    const baseUrl = token.baseUrl || CLOUDCODE_ENDPOINTS[0];
    let projectId = token.projectId;
    if (!projectId) {
      const info = await this.resolveProjectInfo(baseUrl, token.accessToken);
      projectId = info.projectId;
      if (projectId && this.onProjectIdResolved) {
        void this.onProjectIdResolved(token.email, projectId);
      }
    }

    const requestId = `wakeup-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const sessionId = `agm-${Math.random().toString(36).slice(2, 10)}`;
    const body = {
      project: projectId || `projects/wakeup-${sessionId}/locations/global`,
      requestId,
      model: modelKey,
      userAgent: 'antigravity',
      requestType: 'agent',
      request: {
        contents: [
          {
            role: 'user',
            parts: [{ text: promptText.trim() || 'hi' }],
          },
        ],
        session_id: sessionId,
        systemInstruction: {
          parts: [
            {
              text: 'You are Antigravity, a powerful agentic AI coding assistant designed by the Google Deepmind team working on Advanced Agentic Coding.',
            },
          ],
        },
        generationConfig: {
          temperature: 0,
        },
      },
    };

    const res = await fetch(`${baseUrl}/v1internal:streamGenerateContent?alt=sse`, {
      method: 'POST',
      headers: getCloudCodeHeaders(token.accessToken),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(25_000),
    });

    if (res.status === 401) {
      throw new CloudCodeAuthError('Google 授權已過期，請重新登入。', 401);
    }

    const text = await res.text().catch(() => '');
    const durationMs = Date.now() - started;

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${text.slice(0, 140)}`);
    }

    return {
      ok: true,
      durationMs,
      reply: `HTTP 200 (${durationMs}ms)`,
    };
  }

  private errorSnapshot(email: string, errorMessage: string): QuotaSnapshot {
    return {
      timestampIso: new Date().toISOString(),
      source: 'authorized',
      isConnected: false,
      accountEmail: email,
      errorMessage,
      models: [],
      allModels: [],
      groups: [],
    };
  }
}

function isRecord(v: unknown): v is UnknownRecord {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function readString(rec: UnknownRecord | undefined, keys: string[]): string | undefined {
  if (!rec) {
    return undefined;
  }
  for (const key of keys) {
    const val = rec[key];
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
  }
  return undefined;
}

function readNumber(rec: UnknownRecord | undefined, keys: string[]): number | undefined {
  if (!rec) {
    return undefined;
  }
  for (const key of keys) {
    const val = rec[key];
    if (typeof val === 'number' && Number.isFinite(val)) {
      return val;
    }
    if (typeof val === 'string' && val.trim()) {
      const n = Number(val.trim());
      if (Number.isFinite(n)) {
        return n;
      }
    }
  }
  return undefined;
}

function readStringOrNumber(
  rec: UnknownRecord | undefined,
  keys: string[],
): string | number | undefined {
  if (!rec) {
    return undefined;
  }
  for (const key of keys) {
    const val = rec[key];
    if (typeof val === 'number' && Number.isFinite(val)) {
      return val;
    }
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
  }
  return undefined;
}

function extractProjectId(project: unknown): string | undefined {
  if (typeof project === 'string' && project.trim()) {
    return project.trim();
  }
  if (isRecord(project) && typeof project.id === 'string' && project.id.trim()) {
    return project.id.trim();
  }
  return undefined;
}

function extractGroupMetadata(info: RawAuthorizedModelInfo): {
  groupId?: string;
  groupName?: string;
} {
  if (info.quotaGroupId || info.quotaPoolId || info.quotaGroupName || info.quotaPoolName) {
    return {
      groupId: info.quotaGroupId || info.quotaPoolId,
      groupName: info.quotaGroupName || info.quotaPoolName,
    };
  }
  for (const field of [info.quotaGroup, info.quotaPool]) {
    if (isRecord(field)) {
      const id = readString(field, ['id', 'groupId', 'poolId', 'key']);
      const name = readString(field, ['displayName', 'name', 'label', 'groupName', 'poolName']);
      if (id || name) {
        return { groupId: id, groupName: name };
      }
    }
  }
  return {};
}

function extractQuotaBuckets(info: RawAuthorizedModelInfo): UnknownRecord[] {
  const results: UnknownRecord[] = [];
  for (const field of [
    info.quotaWindows,
    info.quotaBuckets,
    info.quotaLimits,
    info.quotaInfos,
    info.quotaBucket,
  ]) {
    if (Array.isArray(field)) {
      for (const item of field) {
        if (isRecord(item)) {
          results.push(unwrapMetric(item));
        }
      }
    } else if (isRecord(field)) {
      const hasDirect =
        readNumber(field, ['remainingFraction', 'remaining_fraction', 'fraction', 'remaining']) !==
          undefined ||
        readString(field, ['resetTime', 'reset_time', 'resetTimestamp', 'reset_timestamp']) !==
          undefined;
      if (hasDirect) {
        results.push(field);
      } else {
        for (const sub of Object.values(field)) {
          if (isRecord(sub)) {
            results.push(unwrapMetric(sub));
          }
        }
      }
    }
  }
  if (results.length === 0 && isRecord(info.quotaInfo)) {
    results.push(info.quotaInfo);
  }
  return results;
}

function unwrapMetric(record: UnknownRecord): UnknownRecord {
  for (const nestedKey of ['quotaInfo', 'quota_info', 'quota', 'limit', 'window', 'bucket']) {
    const nested = record[nestedKey];
    if (isRecord(nested)) {
      return { ...nested, ...record };
    }
  }
  return record;
}

function isArgonWeeklyId(id: string): boolean {
  const s = id.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return s === 'argon-weekly' || /^gemini-argon-(?:.+-)?weekly$/.test(s);
}

function isArgonShortId(id: string): boolean {
  const s = id.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return s === 'argon-5h' || /^gemini-argon-(?:.+-)?5h$/.test(s);
}

function parseQuotaSummaryPools(summary: unknown, now: Date): OfficialSummaryPool[] {
  if (!isRecord(summary) || !Array.isArray(summary.groups)) {
    return [];
  }

  const pools: OfficialSummaryPool[] = [];
  const argonWindows: QuotaWindow[] = [];

  for (const [idx, rawGroup] of summary.groups.entries()) {
    if (!isRecord(rawGroup)) {
      continue;
    }
    const rawBuckets =
      rawGroup.buckets ??
      rawGroup.quotaBuckets ??
      rawGroup.quotaWindows ??
      rawGroup.windows ??
      rawGroup.quotaLimits;
    const bucketList = Array.isArray(rawBuckets)
      ? rawBuckets
      : isRecord(rawBuckets)
        ? Object.values(rawBuckets)
        : [];
    if (bucketList.length === 0) {
      continue;
    }

    const normalWindows: QuotaWindow[] = [];
    for (const [bIdx, rawBucket] of bucketList.entries()) {
      if (!isRecord(rawBucket)) {
        continue;
      }
      const flat = unwrapMetric(rawBucket);
      const frac = readNumber(flat, [
        'remainingFraction',
        'remaining_fraction',
        'fraction',
        'remaining',
      ]);
      const reset = readString(flat, [
        'resetTime',
        'reset_time',
        'resetTimestamp',
        'reset_timestamp',
      ]);
      if (frac === undefined && !reset) {
        continue;
      }
      const rawBucketId =
        readString(flat, ['bucketId', 'quotaBucketId', 'windowId', 'id', 'key']) ||
        `summary-${bIdx}`;

      const win = normalizeQuotaWindow(
        {
          windowId: rawBucketId,
          windowName: readString(flat, ['displayName', 'name', 'label', 'windowName']),
          remainingFraction: frac,
          resetTime: reset,
          quotaBucketType: readStringOrNumber(flat, [
            'quotaBucketType',
            'quota_bucket_type',
            'bucketType',
            'window',
            'type',
          ]),
          source: 'official',
        },
        now,
      );

      if (isArgonWeeklyId(rawBucketId) || isArgonShortId(rawBucketId)) {
        argonWindows.push(win);
      } else {
        normalWindows.push(win);
      }
    }

    if (normalWindows.length === 0) {
      continue;
    }

    const groupName =
      readString(rawGroup, ['displayName', 'name', 'label', 'groupName']) ||
      `Model Quota ${idx + 1}`;
    const rawId = readString(rawGroup, ['id', 'groupId', 'key']) || groupName;
    const groupId = `official:${rawId.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

    pools.push({
      groupId,
      groupName,
      description: readString(rawGroup, ['description']),
      quotaWindows: normalWindows,
    });
  }

  if (argonWindows.length > 0) {
    pools.push({
      groupId: 'official:gemini-4-argon',
      groupName: 'Gemini 4 Argon',
      quotaWindows: argonWindows,
    });
  }

  return pools;
}

function hasGeminiWeeklyBucket(summary: unknown): boolean {
  if (!isRecord(summary) || !Array.isArray(summary.groups)) {
    return false;
  }
  for (const g of summary.groups) {
    if (!isRecord(g)) {
      continue;
    }
    const rawBuckets = g.buckets ?? g.quotaBuckets ?? g.quotaWindows ?? g.windows;
    if (!Array.isArray(rawBuckets)) {
      continue;
    }
    for (const b of rawBuckets) {
      if (!isRecord(b)) {
        continue;
      }
      const id = String(b.id ?? b.bucketId ?? '').toLowerCase();
      if (id.includes('gemini') && id.includes('weekly')) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Verifies that local `agy -p /usage` Gemini 5-hour window matches the active OAuth account's Gemini models
 * so switching between multiple Gmail accounts never mixes weekly quotas across accounts.
 */
function isAgySummaryCompatibleWithModels(
  summary: unknown,
  models?: Record<string, RawAuthorizedModelInfo>,
): boolean {
  if (!isRecord(summary) || !Array.isArray(summary.groups) || !models) {
    return true;
  }

  let cli5hFraction: number | undefined;
  let cli5hResetMs: number | null = null;
  for (const g of summary.groups) {
    if (!isRecord(g)) {
      continue;
    }
    const rawBuckets = g.buckets ?? g.quotaBuckets ?? g.quotaWindows ?? g.windows;
    if (!Array.isArray(rawBuckets)) {
      continue;
    }
    for (const b of rawBuckets) {
      if (!isRecord(b)) {
        continue;
      }
      const id = String(b.id ?? b.bucketId ?? '').toLowerCase();
      if (id.includes('gemini') && (id.includes('5h') || id.includes('five'))) {
        cli5hFraction = readNumber(b, ['remaining_fraction', 'remainingFraction']);
        const rawReset = readString(b, ['reset_time', 'resetTime']);
        const parsed = rawReset ? Date.parse(rawReset) : NaN;
        cli5hResetMs = Number.isFinite(parsed) && parsed > 86_400_000 ? parsed : null;
      }
    }
  }

  const geminiEntries = Object.entries(models).filter(([key, entry]) => {
    const text = `${key} ${entry?.displayName ?? ''}`.toLowerCase();
    return text.includes('gemini') && !text.includes('argon') && !entry?.disabled && !entry?.isInternal;
  });
  if (geminiEntries.length === 0) {
    return true;
  }

  const oauthResetTimes: number[] = [];
  let oauthMinFraction = 1;
  for (const [, entry] of geminiEntries) {
    const frac = readNumber(entry?.quotaInfo, ['remainingFraction', 'remaining_fraction']);
    if (typeof frac === 'number') {
      oauthMinFraction = Math.min(oauthMinFraction, frac);
    }
    const rawReset = readString(entry?.quotaInfo, ['resetTime', 'reset_time']);
    const parsed = rawReset ? Date.parse(rawReset) : NaN;
    if (Number.isFinite(parsed) && parsed > 86_400_000) {
      oauthResetTimes.push(parsed);
    }
  }

  // If both have active reset timestamps, require them to agree within 10 minutes
  if (cli5hResetMs !== null && oauthResetTimes.length > 0) {
    const matchesAny = oauthResetTimes.some((ts) => Math.abs(ts - cli5hResetMs!) <= 10 * 60_000);
    return matchesAny;
  }

  // If one side is full standby (>= 99%, no active timer) and the other is significantly consumed (< 90%)
  if (cli5hResetMs === null && oauthResetTimes.length > 0 && oauthMinFraction < 0.9) {
    return false;
  }
  if (cli5hResetMs !== null && typeof cli5hFraction === 'number' && cli5hFraction < 0.9 && oauthResetTimes.length === 0 && oauthMinFraction >= 0.99) {
    return false;
  }

  return true;
}

function sumGoogleOneCredits(tier?: LoadCodeAssistTier): number | undefined {
  const list = tier?.availableCredits;
  if (!Array.isArray(list) || list.length === 0) {
    return undefined;
  }
  let total = 0;
  let found = false;
  for (const item of list) {
    if (item?.creditType !== 'GOOGLE_ONE_AI') {
      continue;
    }
    const raw = item.creditAmount ?? 0;
    const num = typeof raw === 'number' ? raw : Number.parseFloat(String(raw).replace(/,/g, ''));
    if (Number.isFinite(num)) {
      total += Math.max(0, num);
      found = true;
    }
  }
  return found ? total : undefined;
}
