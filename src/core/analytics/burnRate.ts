import { BurnRateEstimate, QuotaGroup } from '../types';

export interface HistorySample {
  timestampMs: number;
  remainingPercentage: number;
}

const MAX_SAMPLES_PER_GROUP = 48;
const WINDOW_MS = 6 * 3_600_000; // 6 hours sliding window

export class BurnRateAnalyzer {
  private readonly history = new Map<string, HistorySample[]>();

  record(groups: QuotaGroup[], nowMs: number = Date.now()): void {
    for (const group of groups) {
      const list = this.history.get(group.groupId) ?? [];
      const last = list[list.length - 1];

      // Reset history if quota jumped upward significantly (reset cycle occurred)
      if (last && group.remainingPercentage - last.remainingPercentage >= 15) {
        this.history.set(group.groupId, [
          { timestampMs: nowMs, remainingPercentage: group.remainingPercentage },
        ]);
        continue;
      }

      // Avoid duplicate samples within 30s unless percentage changed
      if (
        last &&
        nowMs - last.timestampMs < 30_000 &&
        last.remainingPercentage === group.remainingPercentage
      ) {
        continue;
      }

      list.push({ timestampMs: nowMs, remainingPercentage: group.remainingPercentage });
      const cutoff = nowMs - WINDOW_MS;
      const pruned = list.filter((s) => s.timestampMs >= cutoff).slice(-MAX_SAMPLES_PER_GROUP);
      this.history.set(group.groupId, pruned);
    }
  }

  estimate(group: QuotaGroup, nowMs: number = Date.now()): BurnRateEstimate {
    const samples = this.history.get(group.groupId) ?? [];
    if (samples.length < 2) {
      return {
        groupId: group.groupId,
        ratePerHour: 0,
        estimatedHoursRemaining: null,
        willExhaustBeforeReset: false,
        sampleCount: samples.length,
        trend: 'insufficient',
      };
    }

    const first = samples[0];
    const last = samples[samples.length - 1];
    const elapsedHours = (last.timestampMs - first.timestampMs) / 3_600_000;
    if (elapsedHours <= 0.01) {
      return {
        groupId: group.groupId,
        ratePerHour: 0,
        estimatedHoursRemaining: null,
        willExhaustBeforeReset: false,
        sampleCount: samples.length,
        trend: 'insufficient',
      };
    }

    const consumed = Math.max(0, first.remainingPercentage - last.remainingPercentage);
    const ratePerHour = Math.round((consumed / elapsedHours) * 10) / 10;
    const estimatedHoursRemaining =
      ratePerHour > 0.1
        ? Math.round((group.remainingPercentage / ratePerHour) * 10) / 10
        : null;

    const resetMs = group.resetTimeIso ? new Date(group.resetTimeIso).getTime() - nowMs : null;
    const hoursUntilReset = resetMs !== null && resetMs > 0 ? resetMs / 3_600_000 : null;
    const willExhaustBeforeReset =
      estimatedHoursRemaining !== null &&
      hoursUntilReset !== null &&
      estimatedHoursRemaining < hoursUntilReset;

    // Compare recent half rate vs overall rate for trend
    let trend: BurnRateEstimate['trend'] = 'steady';
    if (samples.length >= 4) {
      const mid = samples[Math.floor(samples.length / 2)];
      const recentHours = (last.timestampMs - mid.timestampMs) / 3_600_000;
      if (recentHours > 0.01) {
        const recentRate = Math.max(0, mid.remainingPercentage - last.remainingPercentage) / recentHours;
        if (recentRate > ratePerHour * 1.25 + 0.5) {
          trend = 'rising';
        } else if (recentRate < ratePerHour * 0.75) {
          trend = 'cooling';
        }
      }
    }

    return {
      groupId: group.groupId,
      ratePerHour,
      estimatedHoursRemaining,
      willExhaustBeforeReset,
      sampleCount: samples.length,
      trend,
    };
  }

  getSparklinePoints(groupId: string): number[] {
    return (this.history.get(groupId) ?? []).map((s) => s.remainingPercentage);
  }

  exportState(): Record<string, HistorySample[]> {
    return Object.fromEntries(this.history.entries());
  }

  importState(data: Record<string, HistorySample[]> | undefined): void {
    if (!data) {
      return;
    }
    this.history.clear();
    for (const [groupId, samples] of Object.entries(data)) {
      if (Array.isArray(samples)) {
        this.history.set(groupId, samples.slice(-MAX_SAMPLES_PER_GROUP));
      }
    }
  }
}
