import {
  ModelQuotaInfo,
  QuotaBottleneck,
  QuotaHealthLevel,
  QuotaWindow,
  QuotaWindowKind,
} from '../types';
import { ModelRegistry, inferModelFamily } from '../registry';

export interface ThresholdOptions {
  warningThreshold: number;
  criticalThreshold: number;
}

export function computeHealthLevel(
  remainingPercentage: number,
  isExhausted: boolean,
  thresholds: ThresholdOptions,
): QuotaHealthLevel {
  if (isExhausted || remainingPercentage <= 0) {
    return 'exhausted';
  }
  if (remainingPercentage <= thresholds.criticalThreshold) {
    return 'critical';
  }
  if (remainingPercentage <= thresholds.warningThreshold) {
    return 'warning';
  }
  return 'healthy';
}

export function formatTimeUntilReset(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) {
    return 'Ready';
  }
  const totalMinutes = Math.floor(ms / 60_000);
  if (totalMinutes < 1) {
    return '< 1m';
  }
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) {
    return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  }
  if (hours > 0) {
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  return `${minutes}m`;
}

export function formatResetTimeDisplay(resetDate: Date | null, now: Date = new Date()): string {
  if (!resetDate || Number.isNaN(resetDate.getTime())) {
    return '—';
  }
  const hh = String(resetDate.getHours()).padStart(2, '0');
  const mm = String(resetDate.getMinutes()).padStart(2, '0');
  const isSameDay =
    resetDate.getFullYear() === now.getFullYear() &&
    resetDate.getMonth() === now.getMonth() &&
    resetDate.getDate() === now.getDate();

  if (isSameDay) {
    return `${hh}:${mm}`;
  }
  const month = String(resetDate.getMonth() + 1).padStart(2, '0');
  const day = String(resetDate.getDate()).padStart(2, '0');
  return `${month}/${day} ${hh}:${mm}`;
}

export function parseResetDate(raw?: string | number | Date | null): Date | null {
  if (!raw) {
    return null;
  }
  const parsed = raw instanceof Date ? raw : new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  // Treat Unix epoch sentinel (e.g. 1970-01-01T00:00:00Z for untouched 100% buckets) as no active timer
  if (parsed.getTime() <= 86_400_000) {
    return null;
  }
  return parsed;
}

export function inferWindowKind(
  windowId?: string,
  windowName?: string,
  bucketType?: string | number,
  timeUntilResetMs?: number,
): QuotaWindowKind {
  const bucketStr = String(bucketType ?? '').trim().toUpperCase();
  if (bucketStr === '1' || /LONG_TERM|WEEK|WEEKLY/.test(bucketStr)) {
    return 'weekly';
  }
  if (bucketStr === '0' || /SHORT_TERM|5H|FIVE_HOUR/.test(bucketStr)) {
    return 'fiveHour';
  }

  const text = `${windowId ?? ''} ${windowName ?? ''}`.toLowerCase();
  if (/week|long[-_\s]?term|7d/.test(text)) {
    return 'weekly';
  }
  if (/5h|five[-_\s]?hour|short[-_\s]?term/.test(text)) {
    return 'fiveHour';
  }
  if (/daily|24h/.test(text)) {
    return 'daily';
  }

  if (timeUntilResetMs && timeUntilResetMs >= 24 * 3_600_000) {
    return 'weekly';
  }
  if (timeUntilResetMs && timeUntilResetMs > 0 && timeUntilResetMs <= 6 * 3_600_000) {
    return 'fiveHour';
  }
  return 'other';
}

export function normalizeQuotaWindow(
  raw: {
    windowId?: string;
    windowName?: string;
    remainingFraction?: number;
    resetTime?: string | number | Date | null;
    quotaBucketType?: string | number;
    source?: 'official' | 'inferred' | 'modelQuota';
  },
  now: Date = new Date(),
): QuotaWindow {
  const resetDate = parseResetDate(raw.resetTime);
  const resetTimeValid = resetDate !== null && resetDate.getTime() > now.getTime();
  const timeUntilResetMs =
    resetTimeValid && resetDate ? Math.max(0, resetDate.getTime() - now.getTime()) : 0;

  // CRITICAL: Proto3 JSON omits remainingFraction when its value is 0 (exhausted).
  let fraction: number;
  if (typeof raw.remainingFraction === 'number' && Number.isFinite(raw.remainingFraction)) {
    fraction = Math.max(0, Math.min(1, raw.remainingFraction));
  } else if (resetDate !== null) {
    fraction = 0;
  } else {
    fraction = 1;
  }

  const remainingPercentage = Math.round(fraction * 100);
  const windowKind = inferWindowKind(
    raw.windowId,
    raw.windowName,
    raw.quotaBucketType,
    timeUntilResetMs,
  );

  return {
    windowId: raw.windowId || defaultWindowId(windowKind),
    windowName: raw.windowName || defaultWindowName(windowKind),
    windowKind,
    remainingFraction: fraction,
    remainingPercentage,
    isExhausted: remainingPercentage <= 0,
    resetTimeIso: resetDate ? resetDate.toISOString() : null,
    timeUntilResetMs,
    timeUntilResetFormatted: resetDate ? formatTimeUntilReset(timeUntilResetMs) : '—',
    resetTimeDisplay: formatResetTimeDisplay(resetDate, now),
    resetTimeValid,
    quotaBucketType: raw.quotaBucketType,
    source: raw.source ?? 'official',
  };
}

function defaultWindowId(kind: QuotaWindowKind): string {
  switch (kind) {
    case 'fiveHour':
      return 'short-term';
    case 'weekly':
      return 'long-term';
    case 'daily':
      return 'daily';
    default:
      return 'default';
  }
}

function defaultWindowName(kind: QuotaWindowKind): string {
  switch (kind) {
    case 'fiveHour':
      return '5-Hour Limit';
    case 'weekly':
      return 'Weekly Limit';
    case 'daily':
      return 'Daily Limit';
    default:
      return 'Model Quota';
  }
}

export interface GroupWindowSummary {
  orderedWindows: QuotaWindow[];
  fiveHourWindow?: QuotaWindow;
  weeklyWindow?: QuotaWindow;
  bottleneck: QuotaBottleneck;
  weeklyLocked: boolean;
  effectivePercentage: number;
  primaryWindow?: QuotaWindow;
  isExhausted: boolean;
  healthLevel: QuotaHealthLevel;
}

/**
 * Evaluates dual-window (5-Hour vs. Weekly) effective quota, bottleneck, and weekly-cap lock.
 */
export function evaluateGroupWindows(
  windows: QuotaWindow[],
  fallbackPercentage: number,
  thresholds: ThresholdOptions,
): GroupWindowSummary {
  const rank = (kind: QuotaWindowKind): number => {
    if (kind === 'fiveHour') {
      return 0;
    }
    if (kind === 'weekly') {
      return 1;
    }
    if (kind === 'daily') {
      return 2;
    }
    return 3;
  };

  const orderedWindows = [...windows].sort((a, b) => rank(a.windowKind) - rank(b.windowKind));

  const fiveHourWindow = orderedWindows
    .filter((w) => w.windowKind === 'fiveHour')
    .sort((a, b) => a.remainingPercentage - b.remainingPercentage)[0];

  const weeklyWindow = orderedWindows
    .filter((w) => w.windowKind === 'weekly')
    .sort((a, b) => a.remainingPercentage - b.remainingPercentage)[0];

  if (orderedWindows.length === 0) {
    const isExhausted = fallbackPercentage <= 0;
    return {
      orderedWindows,
      fiveHourWindow: undefined,
      weeklyWindow: undefined,
      bottleneck: 'none',
      weeklyLocked: false,
      effectivePercentage: fallbackPercentage,
      primaryWindow: undefined,
      isExhausted,
      healthLevel: computeHealthLevel(fallbackPercentage, isExhausted, thresholds),
    };
  }

  // Weekly cap exhaustion overrides 5-hour rolling refills
  const weeklyLocked = Boolean(weeklyWindow?.isExhausted);

  let bottleneck: QuotaBottleneck;
  let primaryWindow: QuotaWindow;

  if (weeklyLocked && weeklyWindow) {
    bottleneck = 'weeklyLocked';
    primaryWindow = weeklyWindow;
  } else if (fiveHourWindow && weeklyWindow) {
    if (weeklyWindow.remainingPercentage < fiveHourWindow.remainingPercentage) {
      bottleneck = 'weekly';
      primaryWindow = weeklyWindow;
    } else {
      bottleneck = 'fiveHour';
      primaryWindow = fiveHourWindow;
    }
  } else {
    bottleneck = 'single';
    primaryWindow = orderedWindows.reduce((low, w) =>
      w.remainingPercentage < low.remainingPercentage ? w : low,
    );
  }

  const effectivePercentage = weeklyLocked ? 0 : primaryWindow.remainingPercentage;
  const isExhausted = weeklyLocked || orderedWindows.some((w) => w.isExhausted);

  return {
    orderedWindows,
    fiveHourWindow,
    weeklyWindow,
    bottleneck,
    weeklyLocked,
    effectivePercentage,
    primaryWindow,
    isExhausted,
    healthLevel: computeHealthLevel(effectivePercentage, isExhausted, thresholds),
  };
}

export interface RawModelQuotaInput {
  modelId: string;
  apiModelKey?: string;
  label?: string;
  remainingFraction?: number;
  resetTime?: string | number | Date | null;
  quotaWindows?: Array<{
    windowId?: string;
    windowName?: string;
    remainingFraction?: number;
    resetTime?: string | number | Date | null;
    quotaBucketType?: string | number;
    source?: 'official' | 'inferred' | 'modelQuota';
  }>;
  quotaGroupId?: string;
  quotaGroupName?: string;
  modelProvider?: string;
  apiProvider?: string;
  isRecommended?: boolean;
  tagTitle?: string;
  supportsImages?: boolean;
  supportsVideo?: boolean;
  supportsThinking?: boolean;
  maxTokens?: number;
  maxOutputTokens?: number;
  supportedMimeTypes?: Record<string, boolean>;
}

export function normalizeModelQuota(
  input: RawModelQuotaInput,
  registry: ModelRegistry,
  now: Date = new Date(),
): ModelQuotaInfo {
  const spec = registry.resolveSpec(input.modelId, input.label);
  const label = input.label?.trim() || spec?.displayName || input.modelId;
  const family = spec?.family ?? inferModelFamily(input.modelId, label);

  const windows: QuotaWindow[] =
    input.quotaWindows && input.quotaWindows.length > 0
      ? input.quotaWindows.map((w) => normalizeQuotaWindow(w, now))
      : [
          normalizeQuotaWindow(
            {
              remainingFraction: input.remainingFraction,
              resetTime: input.resetTime,
              source: 'modelQuota',
            },
            now,
          ),
        ];

  const primaryWindow = windows.reduce((lowest, w) =>
    w.remainingPercentage < lowest.remainingPercentage ? w : lowest,
  );

  return {
    modelId: input.modelId,
    apiModelKey: input.apiModelKey ?? input.modelId,
    catalogId: spec?.id,
    label,
    family,
    remainingFraction: primaryWindow.remainingFraction,
    remainingPercentage: primaryWindow.remainingPercentage,
    isExhausted: primaryWindow.isExhausted,
    resetTimeIso: primaryWindow.resetTimeIso,
    timeUntilResetMs: primaryWindow.timeUntilResetMs,
    timeUntilResetFormatted: primaryWindow.timeUntilResetFormatted,
    resetTimeDisplay: primaryWindow.resetTimeDisplay,
    resetTimeValid: primaryWindow.resetTimeValid,
    isRecommended: input.isRecommended ?? spec?.isDefaultMonitored,
    tagTitle: input.tagTitle,
    modelProvider: input.modelProvider,
    apiProvider: input.apiProvider,
    quotaGroupId: input.quotaGroupId,
    quotaGroupName: input.quotaGroupName,
    quotaWindows: windows,
    capabilities: {
      ...spec?.capabilities,
      contextWindow: input.maxTokens ?? spec?.capabilities.contextWindow,
      maxOutputTokens: input.maxOutputTokens ?? spec?.capabilities.maxOutputTokens,
      supportsImages: input.supportsImages ?? spec?.capabilities.supportsImages,
      supportsVideo: input.supportsVideo ?? spec?.capabilities.supportsVideo,
      supportsThinking: input.supportsThinking ?? spec?.capabilities.supportsThinking,
      supportedMimeTypes: input.supportedMimeTypes ?? spec?.capabilities.supportedMimeTypes,
    },
  };
}

/**
 * Collapse High/Medium/Low thinking variants that share identical remaining % and reset timestamp.
 */
export function collapseIdenticalTierVariants(models: ModelQuotaInfo[]): ModelQuotaInfo[] {
  const buckets = new Map<string, { index: number; collapsed: boolean }>();
  const rows = [...models];
  const dropIndices = new Set<number>();

  models.forEach((model, idx) => {
    const baseLabel = model.label.replace(/\s*\((?:XHigh|High|Medium|Low)\)\s*$/i, '').trim();
    if (!baseLabel || baseLabel === model.label || !model.resetTimeValid) {
      return;
    }
    const sig = `${baseLabel}::${model.remainingPercentage}::${model.resetTimeIso}`;
    const existing = buckets.get(sig);
    if (!existing) {
      buckets.set(sig, { index: idx, collapsed: false });
      return;
    }
    existing.collapsed = true;
    dropIndices.add(idx);
  });

  for (const [, entry] of buckets) {
    if (entry.collapsed) {
      const target = rows[entry.index];
      rows[entry.index] = {
        ...target,
        label: target.label.replace(/\s*\((?:XHigh|High|Medium|Low)\)\s*$/i, '').trim(),
      };
    }
  }

  return rows.filter((_, idx) => !dropIndices.has(idx));
}
