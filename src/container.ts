import * as vscode from 'vscode';
import { ModelRegistry } from './core/registry';
import { BurnRateAnalyzer } from './core/analytics/burnRate';
import { LocalProcessHunter } from './core/providers/localProcessHunter';
import { LocalQuotaProvider } from './core/providers/localQuotaProvider';
import { CloudCodeAuthError, CloudCodeProvider } from './core/providers/cloudCodeProvider';
import { QuotaManager } from './core/providers/quotaManager';
import { syncLiveGeminiCatalog } from './core/providers/geminiCatalogFetcher';
import { I18nService } from './i18n';
import { LogService } from './services/logService';
import { ConfigService } from './services/configService';
import { GoogleOAuthService } from './services/oauthService';
import { CredentialService } from './services/credentialService';
import { NotificationService } from './services/notificationService';
import { WakeupScheduler } from './services/wakeupScheduler';
import { StatusBarController } from './ui/statusBar';
import { QuickPickController } from './ui/quickPick';
import { AccountTreeProvider } from './ui/accountTree';
import { DashboardPanel } from './ui/webview/dashboardPanel';
import { DashboardStatePayload, WebviewToExtensionMessage } from './ui/webview/protocol';

const BURN_RATE_STATE_KEY = 'agMonitor.burnRateHistory';

export class AppContainer implements vscode.Disposable {
  readonly logger: LogService;
  readonly i18n: I18nService;
  readonly config: ConfigService;
  readonly oauth: GoogleOAuthService;
  readonly credentials: CredentialService;
  readonly registry: ModelRegistry;
  readonly burnRate: BurnRateAnalyzer;
  readonly cloudProvider: CloudCodeProvider;
  readonly quotaManager: QuotaManager;
  readonly notifications: NotificationService;
  readonly wakeup: WakeupScheduler;
  readonly statusBar: StatusBarController;
  readonly quickPick: QuickPickController;
  readonly accountTree: AccountTreeProvider;
  readonly dashboard: DashboardPanel;

  private isRefreshing = false;
  private isSigningIn = false;
  private isConfiguringOAuth = false;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(private readonly context: vscode.ExtensionContext) {
    this.logger = new LogService();
    this.i18n = new I18nService();
    this.config = new ConfigService(context);
    this.oauth = new GoogleOAuthService(this.logger, context.secrets, (key) => this.i18n.t(key));
    this.credentials = new CredentialService(context, this.oauth);
    this.registry = new ModelRegistry();
    this.burnRate = new BurnRateAnalyzer();

    const savedHistory = context.globalState.get<Record<string, Array<{ timestampMs: number; remainingPercentage: number }>>>(
      BURN_RATE_STATE_KEY,
    );
    this.burnRate.importState(savedHistory);

    const initialConfig = this.config.getConfig();
    this.logger.setLevel(initialConfig.logLevel);
    this.i18n.setLanguage(initialConfig.language);

    const hunter = new LocalProcessHunter();
    const localProvider = new LocalQuotaProvider(hunter, this.registry);
    this.cloudProvider = new CloudCodeProvider(
      this.registry,
      (email, projectId) => this.credentials.updateProjectId(email, projectId),
      (msg) => this.logger.info(msg),
    );

    this.quotaManager = new QuotaManager(
      localProvider,
      this.cloudProvider,
      this.burnRate,
      () => this.config.getConfig(),
      () => this.config.getPreferences(),
      (forceRefresh) => this.credentials.getActiveToken(forceRefresh),
      (key, params) => this.i18n.t(key, params),
    );

    this.notifications = new NotificationService(this.i18n);
    this.statusBar = new StatusBarController(this.i18n);
    this.dashboard = new DashboardPanel(context.extensionUri);

    this.wakeup = new WakeupScheduler(
      context,
      this.logger,
      async (schedule, manual) => this.executeWakeupSchedule(schedule, manual),
      (key, params) => this.i18n.t(key, params),
    );

    this.accountTree = new AccountTreeProvider(
      this.credentials,
      this.i18n,
      () => this.wakeup.getSchedules(),
    );

    this.quickPick = new QuickPickController(
      this.i18n,
      () => this.refreshQuota(true),
      () => this.openDashboard(),
      () => this.syncGeminiCatalog(),
      () => this.triggerWakeupWithFeedback(),
    );

    this.bindEvents();
  }

  private bindEvents(): void {
    const unsubSnapshot = this.quotaManager.onSnapshot((snapshot) => {
      const cfg = this.config.getConfig();
      const prefs = this.config.getPreferences();
      this.statusBar.update(snapshot, cfg, prefs);
      this.accountTree.refresh(snapshot, cfg.privacyMasked);
      this.notifications.evaluate(snapshot, cfg);
      if (snapshot.isConnected && snapshot.accountEmail && snapshot.plan) {
        void this.credentials.updateAccountMeta(snapshot.accountEmail, {
          tier: snapshot.plan.tierLabel,
          tierKind: snapshot.plan.tierKind,
        });
      }
      void this.context.globalState.update(BURN_RATE_STATE_KEY, this.burnRate.exportState());
      this.pushDashboardState();
    });
    this.disposables.push({ dispose: unsubSnapshot });

    this.disposables.push(
      this.config.onDidChange((cfg) => {
        this.logger.setLevel(cfg.logLevel);
        this.i18n.setLanguage(cfg.language);
        this.quotaManager.startPolling();
        const updated = this.quotaManager.recomputeThresholds(
          cfg.warningThreshold,
          cfg.criticalThreshold,
        );
        if (updated) {
          this.statusBar.update(updated, cfg, this.config.getPreferences());
          this.accountTree.refresh(updated, cfg.privacyMasked);
        }
        this.pushDashboardState();
      }),
    );

    this.disposables.push(
      this.credentials.onDidChange(() => {
        this.accountTree.refresh(
          this.quotaManager.getLastSnapshot(),
          this.config.getConfig().privacyMasked,
        );
        this.pushDashboardState();
      }),
    );

    this.disposables.push(
      this.wakeup.onDidChange(() => {
        this.accountTree.refresh(
          this.quotaManager.getLastSnapshot(),
          this.config.getConfig().privacyMasked,
        );
        this.pushDashboardState();
      }),
    );

    this.disposables.push(
      this.dashboard.onMessage((msg) => {
        void this.handleWebviewMessage(msg);
      }),
    );
  }

  async start(): Promise<void> {
    this.logger.info('Antigravity Quota Monitor starting...');
    this.quotaManager.startPolling();
    this.wakeup.start();
    await this.refreshQuota(false);
  }

  openDashboard(): void {
    this.dashboard.show(this.buildStatePayload());
  }

  async refreshQuota(forceInvalidateLocal = false): Promise<import('./core/types').QuotaSnapshot> {
    this.isRefreshing = true;
    this.pushDashboardState();
    try {
      const snapshot = await this.quotaManager.refresh(forceInvalidateLocal);
      return snapshot;
    } finally {
      this.isRefreshing = false;
      this.pushDashboardState();
    }
  }

  async syncGeminiCatalog(): Promise<void> {
    const apiKey = this.config.getConfig().geminiApiKey;
    if (!apiKey.trim()) {
      void vscode.window.showInformationMessage(this.i18n.t('catalog.noKey'));
      return;
    }
    try {
      const result = await syncLiveGeminiCatalog(apiKey, this.registry);
      this.logger.info(`Synced ${result.syncedCount} live Gemini models.`);
      void vscode.window.showInformationMessage(
        this.i18n.t('catalog.synced', { count: result.syncedCount }),
      );
      this.pushDashboardState();
    } catch (err) {
      this.logger.error('Failed to sync Gemini catalog', err);
      const msg = err instanceof Error ? err.message : String(err);
      void vscode.window.showErrorMessage(this.i18n.t('error.catalogSyncFailed', { msg }));
    }
  }

  async triggerWakeupWithFeedback(scheduleId?: string): Promise<void> {
    const entries = await this.wakeup.triggerNow(scheduleId);
    if (entries.length === 0) {
      const msg = this.i18n.t('wakeup.noEnabled');
      this.dashboard.postMessage({ type: 'toast', level: 'warn', message: msg });
      void vscode.window.showInformationMessage(msg);
      return;
    }
    const latest = entries[entries.length - 1];
    const summary = `${latest.scheduleName}${this.i18n.colon()}${latest.message}`;
    this.dashboard.postMessage({
      type: 'toast',
      level: latest.status === 'error' ? 'error' : 'info',
      message: summary,
    });
    if (latest.status === 'error') {
      void vscode.window.showErrorMessage(summary);
    } else {
      void vscode.window.showInformationMessage(summary);
    }
  }

  async configureGoogleOAuthClient(action: 'import' | 'remove'): Promise<void> {
    if (this.isSigningIn || this.isConfiguringOAuth) {
      void vscode.window.showInformationMessage(this.i18n.t('oauth.busy'));
      return;
    }
    this.isConfiguringOAuth = true;
    try {
      if (action === 'remove') {
        const remove = this.i18n.t('oauth.remove');
        const choice = await vscode.window.showWarningMessage(
          this.i18n.t('oauth.removeConfirm'),
          { modal: true },
          remove,
        );
        if (choice !== remove) {
          return;
        }
        await this.oauth.removeClient();
        void vscode.window.showInformationMessage(this.i18n.t('oauth.removed'));
      } else if (await this.oauth.importClient()) {
        void vscode.window.showInformationMessage(this.i18n.t('oauth.imported'));
      } else {
        return;
      }
      if (this.config.getConfig().quotaSource === 'authorized') {
        await this.refreshQuota(true);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      void vscode.window.showErrorMessage(this.i18n.t('oauth.configureFailed', { msg: message }));
    } finally {
      this.isConfiguringOAuth = false;
    }
  }

  async signInWithGoogle(): Promise<void> {
    if (this.isSigningIn || this.isConfiguringOAuth) {
      return;
    }
    this.isSigningIn = true;
    this.pushDashboardState();
    try {
      const cred = await this.oauth.signInWithGoogle();
      if (!cred) {
        return;
      }
      await this.credentials.saveOAuthCredential(cred);
      if (this.config.getConfig().quotaSource !== 'authorized') {
        await this.config.updateConfig('quotaSource', 'authorized');
      }
      const msg = this.i18n.t('account.added', { email: cred.email });
      this.dashboard.postMessage({ type: 'toast', level: 'info', message: msg });
      void vscode.window.showInformationMessage(msg);
      await this.refreshQuota(true);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error('Google OAuth sign-in failed', err);
      const errText = this.i18n.t('error.signInFailed', { msg: message });
      this.dashboard.postMessage({ type: 'toast', level: 'error', message: errText });
      void vscode.window.showErrorMessage(errText);
    } finally {
      this.isSigningIn = false;
      this.pushDashboardState();
    }
  }

  private async executeWakeupSchedule(
    schedule: import('./core/types').WakeupSchedule,
    manual: boolean,
  ): Promise<import('./services/wakeupScheduler').WakeupExecutionResult> {
    let token = await this.credentials.getTokenForAccount(schedule.accountEmail, false);
    if (!token) {
      return {
        status: 'error',
        message: this.i18n.t('wakeup.noAuth'),
      };
    }

    const rawTargets = schedule.modelIds.filter(Boolean);
    if (rawTargets.length === 0) {
      await this.refreshQuota(true);
      return { status: 'skipped', message: this.i18n.t('wakeup.noModels') };
    }

    let snapshot = this.quotaManager.getLastSnapshot();
    const isSameAccountSnapshot =
      Boolean(snapshot?.isConnected) &&
      (!schedule.accountEmail ||
        !snapshot?.accountEmail ||
        schedule.accountEmail.toLowerCase() === snapshot.accountEmail.toLowerCase());

    // On scheduled runs, refresh snapshot first if stale (>20s) or any reset timestamp has passed
    if (!manual && isSameAccountSnapshot && snapshot) {
      const snapAgeMs = Date.now() - Date.parse(snapshot.timestampIso);
      const anyWindowExpired = snapshot.groups.some((g) =>
        g.quotaWindows.some(
          (w) => w.resetTimeValid && w.resetTimeIso && Date.parse(w.resetTimeIso) <= Date.now(),
        ),
      );
      if (!Number.isFinite(snapAgeMs) || snapAgeMs > 20_000 || anyWindowExpired) {
        snapshot = await this.quotaManager.refresh(false);
      }
    }

    const targetsToPing: string[] = [];
    const skippedReasons: string[] = [];

    // Evaluate Smart Safety Guards PER TARGET MODEL / POOL on scheduled runs
    if (!manual && snapshot?.isConnected && isSameAccountSnapshot) {
      const minWeekly = schedule.minWeeklyGuardPercent ?? 0;

      for (const modelKey of rawTargets) {
        const lowerKey = modelKey.toLowerCase();
        const pool = snapshot.groups.find((g) =>
          g.models.some(
            (m) =>
              (m.apiModelKey ?? m.modelId).toLowerCase() === lowerKey ||
              m.modelId.toLowerCase() === lowerKey ||
              m.label.toLowerCase() === lowerKey,
          ),
        );

        if (pool) {
          const poolLabel = this.i18n.localizePoolName(pool.groupName);
          if (minWeekly > 0 && pool.weeklyWindow && pool.weeklyWindow.remainingPercentage < minWeekly) {
            skippedReasons.push(
              this.i18n.t('wakeup.weeklyGuard', {
                group: poolLabel,
                pct: pool.weeklyWindow.remainingPercentage,
                min: minWeekly,
              }),
            );
            continue;
          }
          if (schedule.onlyWhenFull && pool.remainingPercentage < 100) {
            skippedReasons.push(
              this.i18n.t('wakeup.alreadyActive', {
                group: poolLabel,
                pct: pool.remainingPercentage,
              }),
            );
            continue;
          }
        }
        targetsToPing.push(modelKey);
      }

      if (targetsToPing.length === 0) {
        return {
          status: 'skipped',
          message: Array.from(new Set(skippedReasons)).join(' · '),
        };
      }
    } else {
      targetsToPing.push(...rawTargets);
    }

    const promptText = schedule.promptText || 'hi';
    const outcomes: string[] = [];
    let successCount = 0;

    for (const modelKey of targetsToPing) {
      try {
        const res = await this.cloudProvider.sendWakeupPing(token, modelKey, promptText);
        successCount += 1;
        outcomes.push(`${modelKey}: OK (${res.durationMs}ms)`);
      } catch (err) {
        if (err instanceof CloudCodeAuthError) {
          const refreshed = await this.credentials.getTokenForAccount(schedule.accountEmail, true);
          if (refreshed) {
            token = refreshed;
            try {
              const retryRes = await this.cloudProvider.sendWakeupPing(token, modelKey, promptText);
              successCount += 1;
              outcomes.push(`${modelKey}: OK (${retryRes.durationMs}ms)`);
              continue;
            } catch (retryErr) {
              outcomes.push(
                this.i18n.t('wakeup.failedItem', {
                  model: modelKey,
                  err: retryErr instanceof Error ? retryErr.message : String(retryErr),
                }),
              );
              continue;
            }
          }
        }
        outcomes.push(
          this.i18n.t('wakeup.failedItem', {
            model: modelKey,
            err: err instanceof Error ? err.message : String(err),
          }),
        );
      }
    }

    await this.refreshQuota(true);

    const combinedMessage = [...outcomes, ...Array.from(new Set(skippedReasons))].join(' ｜ ');
    if (successCount > 0) {
      return {
        status: 'success',
        message: combinedMessage,
      };
    }
    return {
      status: 'error',
      message: combinedMessage,
    };
  }

  private buildStatePayload(): DashboardStatePayload {
    return {
      snapshot: this.quotaManager.getLastSnapshot(),
      config: this.config.getConfig(),
      preferences: this.config.getPreferences(),
      quotaChartStyle: this.config.getQuotaChartStyle(),
      accounts: this.credentials.getAccounts(),
      catalog: this.registry.getAllSpecs(),
      schedules: this.wakeup.getSchedules(),
      wakeupHistory: this.wakeup.getHistory(),
      locale: this.i18n.getLocale(),
      isRefreshing: this.isRefreshing,
      isSigningIn: this.isSigningIn,
    };
  }

  private pushDashboardState(): void {
    this.dashboard.postMessage({ type: 'state', payload: this.buildStatePayload() });
  }

  private async handleWebviewMessage(msg: WebviewToExtensionMessage): Promise<void> {
    switch (msg.type) {
      case 'ready':
        this.pushDashboardState();
        break;
      case 'refresh':
        await this.refreshQuota(true);
        break;
      case 'syncCatalog':
        await this.syncGeminiCatalog();
        break;
      case 'signInGoogle':
        await this.signInWithGoogle();
        break;
      case 'cancelSignIn':
        this.oauth.cancel();
        break;
      case 'togglePinGroup': {
        const nextPrefs = await this.config.togglePinGroup(msg.groupId);
        const snap = this.quotaManager.getLastSnapshot();
        if (snap) {
          this.statusBar.update(snap, this.config.getConfig(), nextPrefs);
        }
        this.pushDashboardState();
        break;
      }
      case 'setQuotaChartStyle':
        await this.config.setQuotaChartStyle(msg.style);
        this.pushDashboardState();
        break;
      case 'updateConfig':
        await this.config.updateConfig(msg.key, msg.value as never);
        if (msg.key === 'quotaSource') {
          await this.refreshQuota(true);
        }
        break;
      case 'switchAccount':
        await this.credentials.setActiveAccount(msg.email);
        await this.refreshQuota(true);
        break;
      case 'addAccount':
        await this.credentials.saveAccount(msg.email, msg.accessToken, msg.label);
        this.dashboard.postMessage({
          type: 'toast',
          level: 'info',
          message: this.i18n.t('account.added', { email: msg.email }),
        });
        await this.refreshQuota(true);
        break;
      case 'removeAccount':
        await this.credentials.removeAccount(msg.email);
        await this.refreshQuota(true);
        break;
      case 'saveSchedule':
        try {
          await this.wakeup.saveSchedule(msg.schedule);
          if (msg.requestId) {
            this.dashboard.postMessage({ type: 'scheduleSaveResult', requestId: msg.requestId });
          }
          this.dashboard.postMessage({
            type: 'toast',
            level: 'info',
            message: this.i18n.t('wakeup.saved', { name: msg.schedule.name }),
          });
        } catch (err) {
          const error = err instanceof Error ? err.message : String(err);
          if (msg.requestId) {
            this.dashboard.postMessage({ type: 'scheduleSaveResult', requestId: msg.requestId, error });
          } else {
            this.dashboard.postMessage({ type: 'toast', level: 'error', message: error });
          }
        }
        break;
      case 'deleteSchedule':
        await this.wakeup.deleteSchedule(msg.id);
        break;
      case 'triggerSchedule':
        await this.triggerWakeupWithFeedback(msg.id);
        break;
      case 'clearWakeupHistory':
        await this.wakeup.clearHistory();
        break;
      case 'openLogs':
        this.logger.show();
        break;
    }
  }

  dispose(): void {
    for (const d of this.disposables) {
      d.dispose();
    }
    this.quotaManager.dispose();
    this.oauth.cancel();
    this.wakeup.dispose();
    this.dashboard.dispose();
    this.statusBar.dispose();
    this.credentials.dispose();
    this.config.dispose();
    this.logger.dispose();
  }
}
