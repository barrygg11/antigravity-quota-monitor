import * as vscode from 'vscode';
import {
  DEFAULT_MONITOR_CONFIG,
  MonitorConfig,
  QuotaChartStyle,
  UserModelPreferences,
} from '../core/types';
import { migrateUserPreferences } from '../core/registry';

const SECTION = 'agMonitor';
const PREFS_KEY = 'agMonitor.userModelPreferences';
const CHART_STYLE_KEY = 'agMonitor.quotaChartStyle';

const DEFAULT_PREFERENCES: UserModelPreferences = {
  pinnedGroups: [],
  pinnedModels: [],
  visibleModels: [],
  groupOrder: [],
  customGroupNames: {},
};

export class ConfigService implements vscode.Disposable {
  private readonly onDidChangeEmitter = new vscode.EventEmitter<MonitorConfig>();
  readonly onDidChange = this.onDidChangeEmitter.event;
  private readonly watcher: vscode.Disposable;

  constructor(private readonly context: vscode.ExtensionContext) {
    this.watcher = vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration(SECTION)) {
        this.onDidChangeEmitter.fire(this.getConfig());
      }
    });
  }

  getConfig(): MonitorConfig {
    const cfg = vscode.workspace.getConfiguration(SECTION);
    return {
      quotaSource: cfg.get('quotaSource', DEFAULT_MONITOR_CONFIG.quotaSource),
      displayMode: cfg.get('displayMode', DEFAULT_MONITOR_CONFIG.displayMode),
      refreshInterval: cfg.get('refreshInterval', DEFAULT_MONITOR_CONFIG.refreshInterval),
      statusBarFormat: cfg.get('statusBarFormat', DEFAULT_MONITOR_CONFIG.statusBarFormat),
      showCredits: cfg.get('showCredits', DEFAULT_MONITOR_CONFIG.showCredits),
      warningThreshold: cfg.get('warningThreshold', DEFAULT_MONITOR_CONFIG.warningThreshold),
      criticalThreshold: cfg.get('criticalThreshold', DEFAULT_MONITOR_CONFIG.criticalThreshold),
      notificationEnabled: cfg.get('notificationEnabled', DEFAULT_MONITOR_CONFIG.notificationEnabled),
      privacyMasked: cfg.get('privacyMasked', DEFAULT_MONITOR_CONFIG.privacyMasked),
      language: cfg.get('language', DEFAULT_MONITOR_CONFIG.language),
      geminiApiKey: cfg.get('geminiApiKey', DEFAULT_MONITOR_CONFIG.geminiApiKey),
      logLevel: cfg.get('logLevel', DEFAULT_MONITOR_CONFIG.logLevel),
    };
  }

  async updateConfig<K extends keyof MonitorConfig>(
    key: K,
    value: MonitorConfig[K],
  ): Promise<void> {
    const cfg = vscode.workspace.getConfiguration(SECTION);
    await cfg.update(key, value, vscode.ConfigurationTarget.Global);
  }

  getQuotaChartStyle(): QuotaChartStyle {
    return this.context.globalState.get(CHART_STYLE_KEY) === 'arcs' ? 'arcs' : 'segments';
  }

  async setQuotaChartStyle(style: QuotaChartStyle): Promise<void> {
    await this.context.globalState.update(CHART_STYLE_KEY, style);
  }

  getPreferences(): UserModelPreferences {
    const stored = this.context.globalState.get<Partial<UserModelPreferences>>(PREFS_KEY);
    const merged: UserModelPreferences = {
      ...DEFAULT_PREFERENCES,
      ...stored,
      pinnedGroups: stored?.pinnedGroups ?? [],
      pinnedModels: stored?.pinnedModels ?? [],
      visibleModels: stored?.visibleModels ?? [],
      groupOrder: stored?.groupOrder ?? [],
      customGroupNames: stored?.customGroupNames ?? {},
    };
    const { preferences, summary } = migrateUserPreferences(merged);
    if (summary.changed) {
      void this.savePreferences(preferences);
    }
    return preferences;
  }

  async savePreferences(prefs: UserModelPreferences): Promise<void> {
    await this.context.globalState.update(PREFS_KEY, prefs);
  }

  async togglePinGroup(groupId: string): Promise<UserModelPreferences> {
    const prefs = this.getPreferences();
    const exists = prefs.pinnedGroups.includes(groupId);
    const next: UserModelPreferences = {
      ...prefs,
      pinnedGroups: exists
        ? prefs.pinnedGroups.filter((id) => id !== groupId)
        : [...prefs.pinnedGroups, groupId],
    };
    await this.savePreferences(next);
    return next;
  }

  dispose(): void {
    this.watcher.dispose();
    this.onDidChangeEmitter.dispose();
  }
}
