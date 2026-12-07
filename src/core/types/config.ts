import { QuotaSource } from './quota';

export type DisplayMode = 'webview' | 'quickpick';
export type QuotaChartStyle = 'segments' | 'arcs';

export type StatusBarFormat =
  | 'icon'
  | 'dot'
  | 'percent'
  | 'compact'
  | 'namePercent'
  | 'standard';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export type LanguageSetting = 'auto' | 'en' | 'zh-tw' | 'zh-cn';

export interface MonitorConfig {
  quotaSource: QuotaSource;
  displayMode: DisplayMode;
  refreshInterval: number;
  statusBarFormat: StatusBarFormat;
  showCredits: boolean;
  warningThreshold: number;
  criticalThreshold: number;
  notificationEnabled: boolean;
  privacyMasked: boolean;
  language: LanguageSetting;
  geminiApiKey: string;
  logLevel: LogLevel;
}

export interface UserModelPreferences {
  pinnedGroups: string[];
  pinnedModels: string[];
  visibleModels: string[];
  groupOrder: string[];
  customGroupNames: Record<string, string>;
}

export const DEFAULT_MONITOR_CONFIG: MonitorConfig = {
  quotaSource: 'authorized',
  displayMode: 'webview',
  refreshInterval: 120,
  statusBarFormat: 'standard',
  showCredits: true,
  warningThreshold: 30,
  criticalThreshold: 10,
  notificationEnabled: true,
  privacyMasked: false,
  language: 'zh-tw',
  geminiApiKey: '',
  logLevel: 'info',
};
