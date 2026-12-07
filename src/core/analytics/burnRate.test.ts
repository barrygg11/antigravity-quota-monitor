import { describe, expect, it } from 'vitest';
import { BurnRateAnalyzer } from './burnRate';
import { QuotaGroup } from '../types';

function makeGroup(pct: number, resetIso: string): QuotaGroup {
  return {
    groupId: 'family:gemini-4',
    groupName: 'Gemini 4 Frontier',
    family: 'gemini-4',
    models: [],
    quotaWindows: [],
    bottleneck: 'single',
    weeklyLocked: false,
    remainingPercentage: pct,
    resetTimeIso: resetIso,
    resetTimeDisplay: '14:00',
    timeUntilResetFormatted: '4h',
    isExhausted: pct <= 0,
    healthLevel: pct <= 10 ? 'critical' : pct <= 30 ? 'warning' : 'healthy',
  };
}

describe('BurnRateAnalyzer', () => {
  it('computes hourly burn rate and detects early exhaustion risk', () => {
    const analyzer = new BurnRateAnalyzer();
    const baseMs = Date.parse('2026-12-07T08:00:00.000Z');
    const resetIso = '2026-12-07T13:00:00.000Z'; // 5h from base

    analyzer.record([makeGroup(100, resetIso)], baseMs);
    analyzer.record([makeGroup(80, resetIso)], baseMs + 30 * 60_000); // -40%/hr
    analyzer.record([makeGroup(60, resetIso)], baseMs + 60 * 60_000); // -40%/hr

    const est = analyzer.estimate(makeGroup(60, resetIso), baseMs + 60 * 60_000);
    expect(est.ratePerHour).toBe(40);
    expect(est.estimatedHoursRemaining).toBe(1.5);
    expect(est.willExhaustBeforeReset).toBe(true);
    expect(analyzer.getSparklinePoints('family:gemini-4')).toEqual([100, 80, 60]);
  });

  it('resets history cleanly when a quota reset cycle occurs', () => {
    const analyzer = new BurnRateAnalyzer();
    const baseMs = Date.parse('2026-12-07T08:00:00.000Z');
    const resetIso = '2026-12-07T13:00:00.000Z';

    analyzer.record([makeGroup(20, resetIso)], baseMs);
    analyzer.record([makeGroup(100, resetIso)], baseMs + 10 * 60_000);

    expect(analyzer.getSparklinePoints('family:gemini-4')).toEqual([100]);
  });
});
