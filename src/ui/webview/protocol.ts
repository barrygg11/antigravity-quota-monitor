import {
  AccountProfile,
  GeminiModelSpec,
  MonitorConfig,
  QuotaChartStyle,
  QuotaSnapshot,
  UserModelPreferences,
  WakeupHistoryEntry,
  WakeupSchedule,
} from '../../core/types';

export interface DashboardStatePayload {
  snapshot: QuotaSnapshot | null;
  config: MonitorConfig;
  preferences: UserModelPreferences;
  quotaChartStyle: QuotaChartStyle;
  accounts: AccountProfile[];
  catalog: GeminiModelSpec[];
  schedules: WakeupSchedule[];
  wakeupHistory: WakeupHistoryEntry[];
  locale: 'en' | 'zh-tw' | 'zh-cn';
  isRefreshing: boolean;
  isSigningIn: boolean;
}

export interface ScheduleSaveResult {
  type: 'scheduleSaveResult';
  requestId: string;
  error?: string;
}

/** Messages sent from Extension Host -> Webview */
export type ExtensionToWebviewMessage =
  | { type: 'state'; payload: DashboardStatePayload }
  | ScheduleSaveResult
  | { type: 'toast'; level: 'info' | 'warn' | 'error'; message: string };

/** Messages sent from Webview -> Extension Host */
export type WebviewToExtensionMessage =
  | { type: 'ready' }
  | { type: 'refresh' }
  | { type: 'syncCatalog' }
  | { type: 'signInGoogle' }
  | { type: 'cancelSignIn' }
  | { type: 'togglePinGroup'; groupId: string }
  | { type: 'setQuotaChartStyle'; style: QuotaChartStyle }
  | { type: 'updateConfig'; key: keyof MonitorConfig; value: MonitorConfig[keyof MonitorConfig] }
  | { type: 'switchAccount'; email: string }
  | { type: 'addAccount'; email: string; accessToken: string; label?: string }
  | { type: 'removeAccount'; email: string }
  | { type: 'saveSchedule'; schedule: WakeupSchedule; requestId?: string }
  | { type: 'deleteSchedule'; id: string }
  | { type: 'triggerSchedule'; id?: string }
  | { type: 'clearWakeupHistory' }
  | { type: 'openLogs' };
