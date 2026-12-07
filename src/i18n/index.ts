import * as vscode from 'vscode';
import { LanguageSetting } from '../core/types';

export type LocaleCode = 'en' | 'zh-tw' | 'zh-cn';

const MESSAGES: Record<LocaleCode, Record<string, string>> = {
  en: {
    'app.title': 'Antigravity Quota Monitor',
    'status.connecting': 'Connecting...',
    'status.offline': 'Offline',
    'status.refreshing': 'Syncing...',
    'status.localServer': 'Local Server',
    'status.authorized': 'Authorized',
    'status.aiCredits': 'AI Credits',
    'status.promptCredits': 'Prompt Credits',
    'status.colPool': 'Pool',
    'status.col5h': '5h',
    'status.colWeekly': 'Weekly',
    'status.colReset': 'Next Reset',
    'status.clickHint': 'Open quota dashboard',
    'status.clickQuickPick': 'Open quick quota overview',
    'status.quotaOverview': 'Antigravity quota overview',
    'status.remainingQuota': '{pct}% left',
    'status.quotaUnavailable': 'Quota unavailable',
    'status.fullCompact': 'Full',
    'status.offlineHint': 'Antigravity Quota Monitor is offline.',
    'status.fiveHourLabel': '5-Hour Limit',
    'status.weeklyLabel': 'Weekly Limit',
    'status.fullStandby': 'Full · starts timer on next use',
    'status.weeklyUnreported': 'Plan does not report a value',
    'status.resetsAt': 'Resets {clock}',
    'status.refillsAt': 'Refills {clock}',
    'status.weeklyLocked': 'Weekly cap reached (5h refill paused)',
    'status.today': 'Today',
    'status.tomorrow': 'Tomorrow',
    'status.ready': 'Ready',
    'pool.gemini': 'Gemini Models',
    'pool.thirdParty': 'Claude & GPT Models',
    'pool.argon': 'Gemini 4 Argon',
    'quickpick.title': 'Antigravity Quota Overview',
    'quickpick.placeholder': 'Filter models or quota groups...',
    'quickpick.openDashboard': 'Open Telemetry Dashboard',
    'quickpick.refresh': 'Refresh Quota Now',
    'quickpick.syncCatalog': 'Sync Latest Gemini Models',
    'quickpick.actions': 'Actions',
    'quickpick.remaining': '{pct}% remaining · resets in {reset}',
    'quickpick.remainingStandby': '{pct}% remaining · full standby',
    'quickpick.offlineDesc': 'No active quota telemetry',
    'quickpick.ctxSuffix': 'ctx',
    'quickpick.thinking': 'Thinking',
    'quickpick.triggerWakeup': 'Trigger Auto Wake-up Now',
    'quickpick.selectAccount': 'Select an authorized account',
    'quickpick.selectRemoveAccount': 'Select an account to remove',
    'quickpick.noAccounts': 'No authorized Google accounts found.',
    'tree.active': 'Active',
    'tree.localSession': 'Local Session',
    'tree.noAccounts': 'No Authorized Accounts',
    'tree.signInHint': 'Click to sign in with Google',
    'tree.weeklyShort': 'Weekly {pct}%',
    'tree.wakeupLabel': 'Auto Wake-up ({count} active)',
    'tree.wakeupNext': 'Next: {time}',
    'notify.critical': '{group} quota is critically low ({pct}%). Resets in {reset}.',
    'notify.warning': '{group} quota is running low ({pct}%). Resets in {reset}.',
    'notify.exhausted': '{group} quota is exhausted. Resets in {reset}.',
    'account.added': 'Account {email} saved securely.',
    'account.removed': 'Account {email} removed.',
    'account.switched': 'Switched active account to {email}.',
    'oauth.importFile': 'Import Google OAuth Desktop Client',
    'oauth.readClientFailed': 'Could not read the selected JSON file.',
    'oauth.invalidClient': 'Select the JSON downloaded for a Google Cloud Desktop app OAuth client.',
    'oauth.signInAgain': 'Import your Google OAuth Desktop client and sign in again.',
    'oauth.authorizationFailed': 'Google authorization was declined or failed.',
    'oauth.busy': 'Finish the current Google sign-in or OAuth setup first.',
    'oauth.imported': 'Google OAuth client saved. Sign in again for accounts authorized with a different client.',
    'oauth.remove': 'Remove OAuth client',
    'oauth.removeConfirm': 'Remove the local Google OAuth client? Accounts using this client will stop working until it is imported again or you sign in with a new client.',
    'oauth.removed': 'Local Google OAuth client removed.',
    'oauth.configureFailed': 'Could not update Google OAuth setup: {msg}',
    'catalog.synced': 'Synced {count} models from Google Gemini API.',
    'catalog.noKey': 'Set agMonitor.geminiApiKey in settings to sync live models from Gemini API.',
    'error.notSignedIn': 'Not signed in with Google (Gmail). Click below to sign in.',
    'error.authExpired': 'Google sign-in session expired. Please sign in with Google again.',
    'error.authFailed': 'Google authorization failed. Please sign in again: {msg}',
    'error.signInFailed': 'Google sign-in failed: {msg}',
    'error.catalogSyncFailed': 'Gemini catalog sync failed: {msg}',
    'wakeup.saved': 'Saved schedule "{name}".',
    'wakeup.noEnabled': 'No active Auto Wake-up schedules to run.',
    'wakeup.noAuth': 'Not signed in with Google (Gmail); unable to trigger model wake-up.',
    'wakeup.weeklyGuard': 'Weekly guard: {group} at {pct}% (below {min}% threshold), skipped.',
    'wakeup.alreadyActive': 'Pool already active ({group} {pct}%), skipped.',
    'wakeup.noModels': 'No target models selected; performed quota sync only.',
    'wakeup.failedItem': '{model}: failed ({err})',
    'wakeup.emptyCron': 'Please pick at least one time slot or enter a valid Cron expression.',
    'wakeup.invalidCron': 'Invalid Cron expression "{expr}": {err}',
  },
  'zh-tw': {
    'app.title': 'Antigravity 配額監控',
    'status.connecting': '連線中...',
    'status.offline': '離線',
    'status.refreshing': '同步中...',
    'status.localServer': '本地伺服器',
    'status.authorized': '已授權帳號',
    'status.aiCredits': 'AI 點數',
    'status.promptCredits': 'Prompt 點數',
    'status.colPool': '配額池',
    'status.col5h': '5 小時',
    'status.colWeekly': '每週',
    'status.colReset': '下次重置',
    'status.clickHint': '開啟配額儀表板',
    'status.clickQuickPick': '開啟配額快速總覽',
    'status.quotaOverview': 'Antigravity 配額速覽',
    'status.remainingQuota': '剩 {pct}%',
    'status.quotaUnavailable': '尚無額度資料',
    'status.fullCompact': '滿額待命',
    'status.offlineHint': 'Antigravity 配額監控尚未連線。',
    'status.fiveHourLabel': '5 小時限制',
    'status.weeklyLabel': '每週限制',
    'status.fullStandby': '滿額待命（使用後開始倒數）',
    'status.weeklyUnreported': '方案未提供明細',
    'status.resetsAt': '{clock} 重置',
    'status.refillsAt': '{clock} 補充',
    'status.weeklyLocked': '已達每週上限（5 小時補充暫停）',
    'status.today': '今日',
    'status.tomorrow': '明日',
    'status.ready': '已重置',
    'pool.gemini': 'Gemini 模型池',
    'pool.thirdParty': 'Claude 與 GPT 模型池',
    'pool.argon': 'Gemini 4 Argon 專屬池',
    'quickpick.title': 'Antigravity 配額總覽',
    'quickpick.placeholder': '搜尋模型或配額群組...',
    'quickpick.openDashboard': '開啟遙測儀表板',
    'quickpick.refresh': '立即重新整理配額',
    'quickpick.syncCatalog': '同步最新 Gemini 模型清單',
    'quickpick.actions': '快速操作',
    'quickpick.remaining': '剩餘 {pct}% · {reset} 後重置',
    'quickpick.remainingStandby': '剩餘 {pct}% · 滿額待命',
    'quickpick.offlineDesc': '尚未取得配額遙測資料',
    'quickpick.ctxSuffix': '上下文',
    'quickpick.thinking': '深度思考',
    'quickpick.triggerWakeup': '立即執行自動喚醒排程',
    'quickpick.selectAccount': '選擇要切換的授權帳號',
    'quickpick.selectRemoveAccount': '選擇要移除的授權帳號',
    'quickpick.noAccounts': '尚未登入任何 Google 授權帳號。',
    'tree.active': '使用中',
    'tree.localSession': '本地工作階段',
    'tree.noAccounts': '尚未登入 Google 帳號',
    'tree.signInHint': '點擊登入 Gmail',
    'tree.weeklyShort': '每週 {pct}%',
    'tree.wakeupLabel': '自動喚醒（{count} 組啟用）',
    'tree.wakeupNext': '下次：{time}',
    'notify.critical': '{group} 配額已進入危險水位（{pct}%），將於 {reset} 後重置。',
    'notify.warning': '{group} 配額偏低（{pct}%），將於 {reset} 後重置。',
    'notify.exhausted': '{group} 配額已耗盡，將於 {reset} 後重置。',
    'account.added': '已安全儲存帳號 {email}。',
    'account.removed': '已移除帳號 {email}。',
    'account.switched': '已切換使用中帳號至 {email}。',
    'oauth.importFile': '匯入 Google OAuth 桌面應用程式憑證',
    'oauth.readClientFailed': '無法讀取選取的 JSON 檔。',
    'oauth.invalidClient': '請選擇從 Google Cloud 下載的「桌面應用程式」OAuth 憑證 JSON。',
    'oauth.signInAgain': '請匯入 Google OAuth 桌面應用程式憑證，再重新登入。',
    'oauth.authorizationFailed': 'Google 授權已遭拒絕或失敗。',
    'oauth.busy': '請先完成目前的 Google 登入或 OAuth 設定。',
    'oauth.imported': '已儲存 Google OAuth 憑證。先前使用其他 OAuth 憑證授權的帳號需要重新登入。',
    'oauth.remove': '移除 OAuth 憑證',
    'oauth.removeConfirm': '要移除本機的 Google OAuth 憑證嗎？使用此憑證授權的帳號將暫停使用，直到重新匯入或使用新憑證登入。',
    'oauth.removed': '已移除本機的 Google OAuth 憑證。',
    'oauth.configureFailed': '無法更新 Google OAuth 設定：{msg}',
    'catalog.synced': '已從 Google Gemini API 同步 {count} 個模型。',
    'catalog.noKey': '請先在設定中填寫 agMonitor.geminiApiKey 以同步最新 Gemini 模型。',
    'error.notSignedIn': '尚未登入 Google (Gmail) 帳號，請點擊下方按鈕完成登入。',
    'error.authExpired': 'Google 登入授權已過期，請重新點擊「登入 Google (Gmail) 帳號」。',
    'error.authFailed': 'Google 授權驗證失敗，請重新登入：{msg}',
    'error.signInFailed': 'Google 登入失敗：{msg}',
    'error.catalogSyncFailed': 'Gemini 模型庫同步失敗：{msg}',
    'wakeup.saved': '已儲存排程「{name}」。',
    'wakeup.noEnabled': '目前沒有已啟用的自動喚醒排程。',
    'wakeup.noAuth': '尚未登入 Google (Gmail) 帳號，無法執行模型喚醒。',
    'wakeup.weeklyGuard': '週額度保護：{group} 剩餘 {pct}%（低於 {min}% 門檻），已略過。',
    'wakeup.alreadyActive': '配額池已處於倒數中（{group} {pct}%），略過以節省額度。',
    'wakeup.noModels': '未選擇任何喚醒模型，僅執行配額同步。',
    'wakeup.failedItem': '{model}：失敗 ({err})',
    'wakeup.emptyCron': '請至少選擇一個時間或填寫一條有效的 Cron 表達式。',
    'wakeup.invalidCron': '無效的 Cron 表達式「{expr}」：{err}',
  },
  'zh-cn': {
    'app.title': 'Antigravity 配额监控',
    'status.connecting': '连接中...',
    'status.offline': '离线',
    'status.refreshing': '同步中...',
    'status.localServer': '本地服务器',
    'status.authorized': '已授权账号',
    'status.aiCredits': 'AI 积分',
    'status.promptCredits': 'Prompt 积分',
    'status.colPool': '配额池',
    'status.col5h': '5 小时',
    'status.colWeekly': '每周',
    'status.colReset': '下次重置',
    'status.clickHint': '打开配额仪表板',
    'status.clickQuickPick': '打开配额快速总览',
    'status.quotaOverview': 'Antigravity 配额速览',
    'status.remainingQuota': '剩 {pct}%',
    'status.quotaUnavailable': '暂无额度数据',
    'status.fullCompact': '满额待命',
    'status.offlineHint': 'Antigravity 配额监控尚未连接。',
    'status.fiveHourLabel': '5 小时限制',
    'status.weeklyLabel': '每周限制',
    'status.fullStandby': '满额待命（使用后开始倒数）',
    'status.weeklyUnreported': '方案未提供明细',
    'status.resetsAt': '{clock} 重置',
    'status.refillsAt': '{clock} 补充',
    'status.weeklyLocked': '已达每周上限（5 小时补充暂停）',
    'status.today': '今日',
    'status.tomorrow': '明日',
    'status.ready': '已重置',
    'pool.gemini': 'Gemini 模型池',
    'pool.thirdParty': 'Claude 与 GPT 模型池',
    'pool.argon': 'Gemini 4 Argon 专属池',
    'quickpick.title': 'Antigravity 配额总览',
    'quickpick.placeholder': '搜索模型或配额组...',
    'quickpick.openDashboard': '打开遥测仪表板',
    'quickpick.refresh': '立即刷新配额',
    'quickpick.syncCatalog': '同步最新 Gemini 模型清单',
    'quickpick.actions': '快速操作',
    'quickpick.remaining': '剩余 {pct}% · {reset} 后重置',
    'quickpick.remainingStandby': '剩余 {pct}% · 满额待命',
    'quickpick.offlineDesc': '尚未获取配额遥测数据',
    'quickpick.ctxSuffix': '上下文',
    'quickpick.thinking': '深度思考',
    'quickpick.triggerWakeup': '立即执行自动唤醒排程',
    'quickpick.selectAccount': '选择要切换的授权账号',
    'quickpick.selectRemoveAccount': '选择要移除的授权账号',
    'quickpick.noAccounts': '尚未登录任何 Google 授权账号。',
    'tree.active': '使用中',
    'tree.localSession': '本地会话',
    'tree.noAccounts': '尚未登录 Google 账号',
    'tree.signInHint': '点击登录 Gmail',
    'tree.weeklyShort': '每周 {pct}%',
    'tree.wakeupLabel': '自动唤醒（{count} 组启用）',
    'tree.wakeupNext': '下次：{time}',
    'notify.critical': '{group} 配额已进入危险水位（{pct}%），将在 {reset} 后重置。',
    'notify.warning': '{group} 配额偏低（{pct}%），将在 {reset} 后重置。',
    'notify.exhausted': '{group} 配额已耗尽，将在 {reset} 后重置。',
    'account.added': '已安全保存账号 {email}。',
    'account.removed': '已移除账号 {email}。',
    'account.switched': '已切换当前账号至 {email}。',
    'oauth.importFile': '导入 Google OAuth 桌面应用凭据',
    'oauth.readClientFailed': '无法读取所选 JSON 文件。',
    'oauth.invalidClient': '请选择从 Google Cloud 下载的“桌面应用”OAuth 凭据 JSON。',
    'oauth.signInAgain': '请导入 Google OAuth 桌面应用凭据，然后重新登录。',
    'oauth.authorizationFailed': 'Google 授权被拒绝或失败。',
    'oauth.busy': '请先完成当前的 Google 登录或 OAuth 设置。',
    'oauth.imported': '已保存 Google OAuth 凭据。此前使用其他 OAuth 凭据授权的账号需要重新登录。',
    'oauth.remove': '移除 OAuth 凭据',
    'oauth.removeConfirm': '要移除本机的 Google OAuth 凭据吗？使用此凭据授权的账号将暂停使用，直到重新导入或使用新凭据登录。',
    'oauth.removed': '已移除本机的 Google OAuth 凭据。',
    'oauth.configureFailed': '无法更新 Google OAuth 设置：{msg}',
    'catalog.synced': '已从 Google Gemini API 同步 {count} 个模型。',
    'catalog.noKey': '请先在设置中填写 agMonitor.geminiApiKey 以同步最新 Gemini 模型。',
    'error.notSignedIn': '尚未登录 Google (Gmail) 账号，请点击下方按钮完成登录。',
    'error.authExpired': 'Google 登录授权已过期，请重新点击「登录 Google (Gmail) 账号」。',
    'error.authFailed': 'Google 授权验证失败，请重新登录：{msg}',
    'error.signInFailed': 'Google 登录失败：{msg}',
    'error.catalogSyncFailed': 'Gemini 模型库同步失败：{msg}',
    'wakeup.saved': '已保存排程「{name}」。',
    'wakeup.noEnabled': '当前没有已启用的自动唤醒排程。',
    'wakeup.noAuth': '尚未登录 Google (Gmail) 账号，无法执行模型唤醒。',
    'wakeup.weeklyGuard': '周额度保护：{group} 剩余 {pct}%（低于 {min}% 门槛），已跳过。',
    'wakeup.alreadyActive': '配额池已处于倒计时中（{group} {pct}%），跳过以节省额度。',
    'wakeup.noModels': '未选择任何唤醒模型，仅执行配额同步。',
    'wakeup.failedItem': '{model}：失败 ({err})',
    'wakeup.emptyCron': '请至少选择一个时间或填写一条有效的 Cron 表达式。',
    'wakeup.invalidCron': '无效的 Cron 表达式「{expr}」：{err}',
  },
};

export class I18nService {
  private locale: LocaleCode = 'zh-tw';

  setLanguage(setting: LanguageSetting): void {
    if (setting !== 'auto') {
      this.locale = setting;
      return;
    }
    const envLang = (vscode.env.language || 'zh-tw').toLowerCase();
    if (envLang.startsWith('zh-tw') || envLang.startsWith('zh-hant') || envLang.startsWith('zh-hk')) {
      this.locale = 'zh-tw';
    } else if (envLang.startsWith('zh')) {
      this.locale = 'zh-cn';
    } else {
      this.locale = 'en';
    }
  }

  getLocale(): LocaleCode {
    return this.locale;
  }

  colon(): string {
    return this.locale === 'en' ? ': ' : '：';
  }

  localizeWindowName(windowKind: string, fallbackName?: string): string {
    if (windowKind === 'fiveHour') {
      return this.t('status.fiveHourLabel');
    }
    if (windowKind === 'weekly') {
      return this.t('status.weeklyLabel');
    }
    return fallbackName || windowKind;
  }

  localizePoolName(rawName: string): string {
    const lower = rawName.trim().toLowerCase();
    if (lower === 'gemini models' || lower === 'gemini') {
      return this.t('pool.gemini');
    }
    if (lower === 'claude and gpt models' || lower === 'claude & gpt models') {
      return this.t('pool.thirdParty');
    }
    if (lower === 'gemini 4 argon') {
      return this.t('pool.argon');
    }
    return rawName;
  }

  formatDuration(ms: number): string {
    if (!Number.isFinite(ms) || ms <= 0) {
      return this.t('status.ready');
    }
    const totalMinutes = Math.floor(ms / 60_000);
    if (totalMinutes < 1) {
      return this.locale === 'en' ? '< 1m' : this.locale === 'zh-cn' ? '不到 1 分钟' : '不到 1 分鐘';
    }
    const days = Math.floor(totalMinutes / (60 * 24));
    const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
    const minutes = totalMinutes % 60;

    if (this.locale === 'en') {
      if (days > 0) {
        return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
      }
      if (hours > 0) {
        return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
      }
      return `${minutes}m`;
    }

    const hUnit = this.locale === 'zh-cn' ? '小时' : '小時';
    const mUnit = this.locale === 'zh-cn' ? '分' : '分';
    if (days > 0) {
      return hours > 0 ? `${days} 天 ${hours} ${hUnit}` : `${days} 天`;
    }
    if (hours > 0) {
      return minutes > 0 ? `${hours} ${hUnit} ${minutes} ${mUnit}` : `${hours} ${hUnit}`;
    }
    return `${minutes} ${this.locale === 'zh-cn' ? '分钟' : '分鐘'}`;
  }

  formatResetClock(resetIso: string | null, now: Date = new Date()): string {
    if (!resetIso) {
      return '—';
    }
    const d = new Date(resetIso);
    if (Number.isNaN(d.getTime())) {
      return '—';
    }
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startOfTarget = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const diffDays = Math.round((startOfTarget - startOfToday) / 86_400_000);

    if (diffDays === 0) {
      return `${this.t('status.today')} ${hh}:${mm}`;
    }
    if (diffDays === 1) {
      return `${this.t('status.tomorrow')} ${hh}:${mm}`;
    }
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${month}/${day} ${hh}:${mm}`;
  }

  t(key: string, params?: Record<string, string | number>): string {
    const dict = MESSAGES[this.locale] ?? MESSAGES['zh-tw'];
    let text = dict[key] ?? MESSAGES.en[key] ?? key;
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
      }
    }
    return text;
  }
}
