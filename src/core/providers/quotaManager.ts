import {
  MonitorConfig,
  QuotaSnapshot,
  UserModelPreferences,
} from '../types';
import { BurnRateAnalyzer } from '../analytics/burnRate';
import { computeHealthLevel } from '../normalizer/quotaNormalizer';
import { LocalQuotaProvider } from './localQuotaProvider';
import { CloudCodeAuthError, CloudCodeAuthToken, CloudCodeProvider } from './cloudCodeProvider';

export type SnapshotListener = (snapshot: QuotaSnapshot) => void;
export type TranslateFn = (key: string, params?: Record<string, string | number>) => string;

export class QuotaManager {
  private lastSnapshot: QuotaSnapshot | null = null;
  private inFlight: Promise<QuotaSnapshot> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private readonly listeners = new Set<SnapshotListener>();

  constructor(
    private readonly localProvider: LocalQuotaProvider,
    private readonly cloudProvider: CloudCodeProvider,
    private readonly burnRate: BurnRateAnalyzer,
    private readonly getConfig: () => MonitorConfig,
    private readonly getPreferences: () => UserModelPreferences,
    private readonly getAuthToken: (forceRefresh?: boolean) => Promise<CloudCodeAuthToken | null>,
    private readonly t?: TranslateFn,
  ) {}

  recomputeThresholds(warningThreshold: number, criticalThreshold: number): QuotaSnapshot | null {
    if (!this.lastSnapshot || !this.lastSnapshot.isConnected) {
      return this.lastSnapshot;
    }
    const updated: QuotaSnapshot = {
      ...this.lastSnapshot,
      groups: this.lastSnapshot.groups.map((g) => ({
        ...g,
        healthLevel: computeHealthLevel(g.remainingPercentage, g.isExhausted, {
          warningThreshold,
          criticalThreshold,
        }),
      })),
    };
    this.lastSnapshot = updated;
    return updated;
  }

  onSnapshot(listener: SnapshotListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  getLastSnapshot(): QuotaSnapshot | null {
    return this.lastSnapshot;
  }

  startPolling(): void {
    this.stopPolling();
    const intervalMs = Math.max(15, this.getConfig().refreshInterval) * 1000;
    this.timer = setInterval(() => {
      void this.refresh();
    }, intervalMs);
  }

  stopPolling(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async refresh(forceInvalidateLocal = false): Promise<QuotaSnapshot> {
    if (this.inFlight) {
      return this.inFlight;
    }

    if (forceInvalidateLocal) {
      this.localProvider.invalidateCache();
    }

    this.inFlight = this.executeFetch().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  private async executeFetch(): Promise<QuotaSnapshot> {
    const config = this.getConfig();
    const preferences = this.getPreferences();

    let snapshot: QuotaSnapshot;
    if (config.quotaSource === 'authorized') {
      snapshot = await this.fetchAuthorizedWithRetry(config, preferences);
    } else {
      snapshot = await this.localProvider.fetchSnapshot(config, preferences);
    }

    if (snapshot.isConnected && snapshot.groups.length > 0) {
      const nowMs = Date.now();
      this.burnRate.record(snapshot.groups, nowMs);
      snapshot = {
        ...snapshot,
        groups: snapshot.groups.map((g) => ({
          ...g,
          burnRate: this.burnRate.estimate(g, nowMs),
          historyPoints: this.burnRate.getSparklinePoints(g.groupId),
        })),
      };
    }

    this.lastSnapshot = snapshot;
    for (const listener of this.listeners) {
      listener(snapshot);
    }
    return snapshot;
  }

  private async fetchAuthorizedWithRetry(
    config: MonitorConfig,
    preferences: UserModelPreferences,
  ): Promise<QuotaSnapshot> {
    const token = await this.getAuthToken(false);
    if (!token) {
      return {
        timestampIso: new Date().toISOString(),
        source: 'authorized',
        isConnected: false,
        errorMessage:
          this.t?.('error.notSignedIn') ??
          '尚未登入 Google (Gmail) 帳號，請點擊下方按鈕完成登入。',
        models: [],
        allModels: [],
        groups: [],
      };
    }

    try {
      return await this.cloudProvider.fetchSnapshot(token, config, preferences);
    } catch (err) {
      if (err instanceof CloudCodeAuthError) {
        const refreshed = await this.getAuthToken(true);
        if (refreshed) {
          try {
            return await this.cloudProvider.fetchSnapshot(refreshed, config, preferences);
          } catch (retryErr) {
            const msg = retryErr instanceof Error ? retryErr.message : String(retryErr);
            return {
              timestampIso: new Date().toISOString(),
              source: 'authorized',
              isConnected: false,
              accountEmail: refreshed.email,
              errorMessage:
                this.t?.('error.authFailed', { msg }) ??
                `Google 授權驗證失敗，請重新登入：${msg}`,
              models: [],
              allModels: [],
              groups: [],
            };
          }
        }
        return {
          timestampIso: new Date().toISOString(),
          source: 'authorized',
          isConnected: false,
          accountEmail: token.email,
          errorMessage:
            this.t?.('error.authExpired') ??
            'Google 登入授權已過期，請重新點擊「登入 Google (Gmail) 帳號」。',
          models: [],
          allModels: [],
          groups: [],
        };
      }
      const msg = err instanceof Error ? err.message : String(err);
      return {
        timestampIso: new Date().toISOString(),
        source: 'authorized',
        isConnected: false,
        accountEmail: token.email,
        errorMessage: msg,
        models: [],
        allModels: [],
        groups: [],
      };
    }
  }

  dispose(): void {
    this.stopPolling();
    this.listeners.clear();
  }
}
