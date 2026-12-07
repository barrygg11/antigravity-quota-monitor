export type QuotaSource = 'local' | 'authorized';

export type QuotaHealthLevel = 'healthy' | 'warning' | 'critical' | 'exhausted' | 'unknown';

export type PlanTierKind = 'free' | 'pro' | 'ultra' | 'enterprise' | 'unknown';

export type QuotaWindowKind = 'fiveHour' | 'weekly' | 'daily' | 'other';

export type QuotaBottleneck = 'fiveHour' | 'weekly' | 'weeklyLocked' | 'single' | 'none';

export type ThinkingLevel = 'low' | 'medium' | 'high' | 'xhigh';

export type ModelFamily =
  | 'gemini-4'
  | 'gemini-3.8'
  | 'gemini-3.5'
  | 'gemini-specialized'
  | 'claude'
  | 'openai'
  | 'other';

export interface AccountPlanInfo {
  tierKind: PlanTierKind;
  tierId?: string;
  tierLabel: string;
  tierDescription?: string;
  hasFiveHourRefresh: boolean;
  hasWeeklyCap: boolean;
  availableAICredits?: number;
  projectId?: string;
}

export interface ModelCapabilities {
  contextWindow?: number;
  maxOutputTokens?: number;
  supportsImages?: boolean;
  supportsVideo?: boolean;
  supportsAudio?: boolean;
  supportsThinking?: boolean;
  thinkingLevels?: ThinkingLevel[];
  supportsComputerUse?: boolean;
  supportsRealtime?: boolean;
  supportedMimeTypes?: Record<string, boolean>;
}

export type ModelPowerLevel = 'high' | 'medium' | 'low' | 'specialized';

export interface LocalizedText {
  'zh-tw': string;
  'zh-cn': string;
  en: string;
}

export interface GeminiModelSpec {
  id: string;
  displayName: string;
  family: ModelFamily;
  tier: 'frontier' | 'workhorse' | 'lite' | 'specialized';
  rank: number;
  powerLevel: ModelPowerLevel;
  useCase: LocalizedText;
  role: string;
  roleI18n?: LocalizedText;
  includedInPlans?: PlanTierKind[];
  sharedPool?: 'gemini' | '3p';
  aliases?: string[];
  placeholderIds?: string[];
  capabilities: ModelCapabilities;
  isDefaultMonitored?: boolean;
  deprecated?: boolean;
}

export interface QuotaWindow {
  windowId: string;
  windowName: string;
  windowKind: QuotaWindowKind;
  remainingFraction?: number;
  remainingPercentage: number;
  isExhausted: boolean;
  resetTimeIso: string | null;
  timeUntilResetMs: number;
  timeUntilResetFormatted: string;
  resetTimeDisplay: string;
  resetTimeValid: boolean;
  quotaBucketType?: string | number;
  source: 'official' | 'inferred' | 'modelQuota';
}

export interface ModelQuotaInfo {
  modelId: string;
  apiModelKey?: string;
  catalogId?: string;
  label: string;
  family: ModelFamily;
  remainingFraction?: number;
  remainingPercentage: number;
  isExhausted: boolean;
  resetTimeIso: string | null;
  timeUntilResetMs: number;
  timeUntilResetFormatted: string;
  resetTimeDisplay: string;
  resetTimeValid: boolean;
  isRecommended?: boolean;
  tagTitle?: string;
  modelProvider?: string;
  apiProvider?: string;
  quotaGroupId?: string;
  quotaGroupName?: string;
  quotaWindows?: QuotaWindow[];
  capabilities: ModelCapabilities;
}

export interface BurnRateEstimate {
  groupId: string;
  ratePerHour: number; // percentage points consumed per hour
  estimatedHoursRemaining: number | null;
  willExhaustBeforeReset: boolean;
  sampleCount: number;
  trend: 'rising' | 'steady' | 'cooling' | 'insufficient';
}

export interface QuotaGroup {
  groupId: string;
  groupName: string;
  description?: string;
  family: ModelFamily;
  models: ModelQuotaInfo[];
  quotaWindows: QuotaWindow[];
  fiveHourWindow?: QuotaWindow;
  weeklyWindow?: QuotaWindow;
  bottleneck: QuotaBottleneck;
  weeklyLocked: boolean;
  providerGroup?: string;
  remainingPercentage: number;
  resetTimeIso: string | null;
  resetTimeDisplay: string;
  timeUntilResetFormatted: string;
  isExhausted: boolean;
  healthLevel: QuotaHealthLevel;
  burnRate?: BurnRateEstimate;
  historyPoints?: number[]; // recent percentages for sparkline
}

export interface PromptCreditsInfo {
  available: number;
  monthly: number;
  usedPercentage: number;
  remainingPercentage: number;
}

export interface UserInfo {
  email?: string;
  name?: string;
  tier?: string;
  userId?: string;
}

export interface SanitizedDiagnostics {
  capturedAtIso: string;
  source: QuotaSource;
  endpointUsed?: string;
  rawTierId?: string;
  rawTierName?: string;
  resolvedTierKind: PlanTierKind;
  hasProjectId: boolean;
  availableAICredits?: number;
  rawModelCount: number;
  summaryGroupCount: number;
  groups: Array<{
    groupId: string;
    groupName: string;
    modelCount: number;
    bottleneck: QuotaBottleneck;
    windows: Array<{
      windowId: string;
      windowKind: QuotaWindowKind;
      remainingPercentage: number;
      resetTimeIso: string | null;
      bucketType?: string | number;
    }>;
  }>;
}

export interface QuotaSnapshot {
  timestampIso: string;
  source: QuotaSource;
  isConnected: boolean;
  errorMessage?: string;
  plan?: AccountPlanInfo;
  availableAICredits?: number;
  promptCredits?: PromptCreditsInfo;
  userInfo?: UserInfo;
  accountEmail?: string;
  activeModelId?: string;
  models: ModelQuotaInfo[];
  allModels: ModelQuotaInfo[];
  groups: QuotaGroup[];
  diagnostics?: SanitizedDiagnostics;
}

export interface AccountProfile {
  email: string;
  label?: string;
  isActive: boolean;
  source: 'oauth' | 'local';
  lastSyncedIso?: string;
  tier?: string;
  tierKind?: PlanTierKind;
  error?: string;
}

export type WakeupScheduleMode = 'visual' | 'cron';

export interface WakeupTimeSlot {
  hour: number;
  minute: number;
}

export interface WakeupSchedule {
  id: string;
  name: string;
  enabled: boolean;
  mode?: WakeupScheduleMode;
  daysOfWeek?: number[];
  timeSlots?: WakeupTimeSlot[];
  cronExpressions?: string[];
  cronExpression: string;
  modelIds: string[];
  accountEmail?: string;
  onlyWhenFull?: boolean;
  minWeeklyGuardPercent?: number;
  promptText?: string;
  lastRunIso?: string;
  lastStatus?: 'success' | 'skipped' | 'error';
  lastMessage?: string;
  nextRunIso?: string | null;
}

export interface WakeupHistoryEntry {
  id: string;
  timestampIso: string;
  scheduleId: string;
  scheduleName: string;
  accountEmail?: string;
  models: string[];
  status: 'success' | 'skipped' | 'error';
  durationMs: number;
  message: string;
}
