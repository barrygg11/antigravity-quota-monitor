import { describe, expect, it } from 'vitest';
import { ModelRegistry } from '../registry';
import { DEFAULT_MONITOR_CONFIG } from '../types';
import {
  collapseIdenticalTierVariants,
  computeHealthLevel,
  evaluateGroupWindows,
  formatTimeUntilReset,
  normalizeModelQuota,
  normalizeQuotaWindow,
} from './quotaNormalizer';
import { resolveQuotaGroups } from './groupResolver';
import { resolveAccountPlan } from './planResolver';
import { CloudCodeProvider } from '../providers/cloudCodeProvider';

describe('QuotaNormalizer, PlanResolver & Official Quota Pools', () => {
  const registry = new ModelRegistry();
  const now = new Date('2026-12-07T08:00:00.000Z');

  it('computes health levels accurately against thresholds', () => {
    const thresholds = { warningThreshold: 30, criticalThreshold: 10 };
    expect(computeHealthLevel(85, false, thresholds)).toBe('healthy');
    expect(computeHealthLevel(28, false, thresholds)).toBe('warning');
    expect(computeHealthLevel(8, false, thresholds)).toBe('critical');
    expect(computeHealthLevel(0, true, thresholds)).toBe('exhausted');
  });

  it('formats countdown durations cleanly', () => {
    expect(formatTimeUntilReset(0)).toBe('Ready');
    expect(formatTimeUntilReset(30_000)).toBe('< 1m');
    expect(formatTimeUntilReset(45 * 60_000)).toBe('45m');
    expect(formatTimeUntilReset(4 * 3_600_000 + 40 * 60_000)).toBe('4h 40m');
    expect(formatTimeUntilReset(2 * 86_400_000 + 3 * 3_600_000)).toBe('2d 3h');
  });

  it('enriches models with Gemini 4 capabilities and collapses identical tier variants', () => {
    const high = normalizeModelQuota(
      {
        modelId: 'gemini-4-neon-high',
        label: 'Gemini 4 Neon (High)',
        remainingFraction: 0.72,
        resetTime: '2026-12-07T12:30:00.000Z',
      },
      registry,
      now,
    );
    const low = normalizeModelQuota(
      {
        modelId: 'gemini-4-neon-low',
        label: 'Gemini 4 Neon (Low)',
        remainingFraction: 0.72,
        resetTime: '2026-12-07T12:30:00.000Z',
      },
      registry,
      now,
    );

    expect(high.family).toBe('gemini-4');
    expect(high.capabilities.contextWindow).toBe(1_048_576);
    expect(high.capabilities.thinkingLevels).toContain('xhigh');

    const collapsed = collapseIdenticalTierVariants([high, low]);
    expect(collapsed).toHaveLength(1);
    expect(collapsed[0].label).toBe('Gemini 4 Neon');
  });

  it('overrides 5-hour refill when weekly cap is exhausted (weeklyLocked)', () => {
    const fiveH = normalizeQuotaWindow(
      {
        windowId: 'gemini-5h',
        remainingFraction: 0.85,
        resetTime: '2026-12-07T11:00:00.000Z',
        quotaBucketType: 'SHORT_TERM',
      },
      now,
    );
    const weekly = normalizeQuotaWindow(
      {
        windowId: 'gemini-weekly',
        remainingFraction: 0,
        resetTime: '2026-12-12T08:00:00.000Z',
        quotaBucketType: 'LONG_TERM',
      },
      now,
    );

    const evaluated = evaluateGroupWindows([fiveH, weekly], 85, {
      warningThreshold: 30,
      criticalThreshold: 10,
    });

    expect(evaluated.weeklyLocked).toBe(true);
    expect(evaluated.bottleneck).toBe('weeklyLocked');
    expect(evaluated.effectivePercentage).toBe(0);
    expect(evaluated.healthLevel).toBe('exhausted');
    expect(evaluated.primaryWindow?.windowKind).toBe('weekly');
  });

  it('distinguishes Free (weekly-only) vs Pro / Ultra (5h + weekly) plans', () => {
    const freePlan = resolveAccountPlan({ tierId: 'free-tier', isPaid: false }, []);
    expect(freePlan.tierKind).toBe('free');
    expect(freePlan.hasFiveHourRefresh).toBe(false);
    expect(freePlan.hasWeeklyCap).toBe(true);

    const proPlan = resolveAccountPlan(
      { tierId: 'g1-pro-tier', isPaid: true, availableAICredits: 2500 },
      [],
    );
    expect(proPlan.tierKind).toBe('pro');
    expect(proPlan.tierLabel).toBe('Google AI Pro');
    expect(proPlan.hasFiveHourRefresh).toBe(true);

    const ultraPlan = resolveAccountPlan({ tierId: 'g1-ultra-tier', isPaid: true }, []);
    expect(ultraPlan.tierKind).toBe('ultra');
    expect(ultraPlan.tierLabel).toBe('Google AI Ultra');
  });

  it('separates Gemini, Argon, and 3P Claude/GPT official pools with 5h + Weekly windows', () => {
    const provider = new CloudCodeProvider(registry);
    const snapshot = provider.parseResponse(
      {
        models: {
          'gemini-4-neon': {
            displayName: 'Gemini 4 Neon',
            model: 'gemini-4-neon',
            modelProvider: 'MODEL_PROVIDER_GOOGLE',
            quotaInfo: { remaining_fraction: 0.64, reset_time: '2026-12-07T11:30:00.000Z' },
          },
          'gemini-4-argon': {
            displayName: 'Gemini 4 Argon',
            model: 'gemini-4-argon',
            modelProvider: 'MODEL_PROVIDER_GOOGLE',
            quotaInfo: { remaining_fraction: 0.5, reset_time: '2026-12-13T08:00:00.000Z' },
          },
          'claude-sonnet-4-6': {
            displayName: 'Claude Sonnet 4.6',
            model: 'MODEL_PLACEHOLDER_M35',
            modelProvider: 'MODEL_PROVIDER_ANTHROPIC',
            quotaInfo: { remaining_fraction: 0.82, reset_time: '2026-12-07T12:00:00.000Z' },
          },
        },
        quota_summary: {
          groups: [
            {
              id: 'gemini',
              displayName: 'Gemini Models',
              buckets: [
                {
                  bucketId: 'gemini-5h',
                  remaining_fraction: 0.64,
                  reset_time: '2026-12-07T11:30:00.000Z',
                  quotaBucketType: 'SHORT_TERM',
                },
                {
                  bucketId: 'gemini-weekly',
                  remaining_fraction: 0.86,
                  reset_time: '2026-12-12T08:00:00.000Z',
                  quotaBucketType: 'LONG_TERM',
                },
                {
                  bucketId: 'gemini-argon-wtu-weekly',
                  remaining_fraction: 0.5,
                  reset_time: '2026-12-13T08:00:00.000Z',
                  quotaBucketType: 'LONG_TERM',
                },
              ],
            },
            {
              id: '3p',
              displayName: 'Claude & GPT Models',
              buckets: [
                {
                  bucketId: '3p-5h',
                  remaining_fraction: 0.82,
                  reset_time: '2026-12-07T12:00:00.000Z',
                  quotaBucketType: 'SHORT_TERM',
                },
                {
                  bucketId: '3p-weekly',
                  remaining_fraction: 0.91,
                  reset_time: '2026-12-12T08:00:00.000Z',
                  quotaBucketType: 'LONG_TERM',
                },
              ],
            },
          ],
        },
      },
      'user@gmail.com',
      DEFAULT_MONITOR_CONFIG,
      {
        pinnedGroups: [],
        pinnedModels: [],
        visibleModels: [],
        groupOrder: [],
        customGroupNames: {},
      },
      now,
      { tierId: 'g1-pro-tier', isPaid: true, availableAICredits: 4200, projectId: 'proj-1' },
    );

    expect(snapshot.plan?.tierKind).toBe('pro');
    expect(snapshot.groups).toHaveLength(3);

    const geminiPool = snapshot.groups.find((g) => g.groupName === 'Gemini Models');
    expect(geminiPool?.fiveHourWindow?.remainingPercentage).toBe(64);
    expect(geminiPool?.weeklyWindow?.remainingPercentage).toBe(86);
    expect(geminiPool?.bottleneck).toBe('fiveHour');
    expect(geminiPool?.models.map((m) => m.modelId)).toEqual(['gemini-4-neon']);

    const argonPool = snapshot.groups.find((g) => g.groupId === 'official:gemini-4-argon');
    expect(argonPool?.weeklyWindow?.remainingPercentage).toBe(50);
    expect(argonPool?.models.map((m) => m.modelId)).toEqual(['gemini-4-argon']);

    const thirdPartyPool = snapshot.groups.find((g) => g.groupName === 'Claude & GPT Models');
    expect(thirdPartyPool?.fiveHourWindow?.remainingPercentage).toBe(82);
    expect(thirdPartyPool?.weeklyWindow?.remainingPercentage).toBe(91);
    expect(thirdPartyPool?.models).toHaveLength(1);

    expect(snapshot.diagnostics?.summaryGroupCount).toBe(3);
    expect(snapshot.diagnostics?.resolvedTierKind).toBe('pro');
  });

  it('treats omitted Proto3 remainingFraction with future resetTime as 0% exhausted', () => {
    const exhausted = normalizeModelQuota(
      {
        modelId: 'gemini-4-carbon',
        remainingFraction: undefined,
        resetTime: '2026-12-07T12:00:00.000Z',
      },
      registry,
      now,
    );
    expect(exhausted.remainingPercentage).toBe(0);
    expect(exhausted.isExhausted).toBe(true);
  });

  it('parses agy CLI /usage JSON with Gemini 5h + Weekly reset times and ignores 1970 epoch sentinel', () => {
    const provider = new CloudCodeProvider(registry);
    const snapshot = provider.parseResponse(
      {
        models: {
          'gemini-4-hydrogen-sonar': {
            displayName: 'gemini-4-hydrogen-sonar',
            model: 'MODEL_PLACEHOLDER_M578',
            quotaInfo: { remaining_fraction: 0.4, reset_time: '2026-12-07T06:10:40Z' },
          },
          'claude-opus-5-5-low': {
            displayName: 'Claude Opus 5.5 (Low)',
            model: 'MODEL_PLACEHOLDER_M400',
            quotaInfo: { remaining_fraction: 1 },
          },
        },
        quotaSummary: {
          groups: [
            {
              name: 'Gemini Models',
              buckets: [
                {
                  id: 'gemini-weekly',
                  name: 'Weekly Limit Remaining',
                  window: 'weekly',
                  remaining_fraction: 0.8222,
                  reset_time: '2026-12-13T00:51:32Z',
                },
                {
                  id: 'gemini-5h',
                  name: 'Five Hour Limit Remaining',
                  window: '5h',
                  remaining_fraction: 0.4,
                  reset_time: '2026-12-07T11:22:00Z',
                },
              ],
            },
            {
              name: 'Claude and GPT models',
              buckets: [
                {
                  id: '3p-weekly',
                  name: 'Weekly Limit Remaining',
                  window: 'weekly',
                  remaining_fraction: 1,
                  reset_time: '1970-01-01T00:00:00Z',
                },
              ],
            },
          ],
        },
      },
      'user@gmail.com',
      DEFAULT_MONITOR_CONFIG,
      {
        pinnedGroups: [],
        pinnedModels: [],
        visibleModels: [],
        groupOrder: [],
        customGroupNames: {},
      },
      now,
    );

    const gemini = snapshot.groups.find((g) => g.groupName === 'Gemini Models');
    expect(gemini?.fiveHourWindow?.remainingPercentage).toBe(40);
    expect(gemini?.fiveHourWindow?.resetTimeValid).toBe(true);
    expect(gemini?.weeklyWindow?.remainingPercentage).toBe(82);
    expect(gemini?.weeklyWindow?.resetTimeIso).toBe('2026-12-13T00:51:32.000Z');
    expect(gemini?.bottleneck).toBe('fiveHour');

    const claude = snapshot.groups.find((g) => g.groupName === 'Claude and GPT models');
    expect(claude?.weeklyWindow?.remainingPercentage).toBe(100);
    expect(claude?.weeklyWindow?.resetTimeIso).toBeNull();
    expect(claude?.weeklyWindow?.resetTimeValid).toBe(false);
  });

  it('falls back to provider pools cleanly when quota_summary is absent', () => {
    const m1 = normalizeModelQuota(
      { modelId: 'gemini-4-carbon', remainingFraction: 0.25, resetTime: '2026-12-07T10:00:00.000Z' },
      registry,
      now,
    );
    const m2 = normalizeModelQuota(
      { modelId: 'gemini-4-hydrogen', remainingFraction: 0.8, resetTime: '2026-12-07T10:00:00.000Z' },
      registry,
      now,
    );
    const groups = resolveQuotaGroups([m1, m2], { warningThreshold: 30, criticalThreshold: 10 });
    expect(groups).toHaveLength(1);
    expect(groups[0].groupName).toBe('Gemini Models');
    expect(groups[0].remainingPercentage).toBe(25);
    expect(groups[0].healthLevel).toBe('warning');
  });
});
