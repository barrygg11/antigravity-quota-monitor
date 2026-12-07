import { useEffect, useState } from 'preact/hooks';
import type { MonitorConfig } from '../../src/core/types';
import {
  DashboardStatePayload,
  ExtensionToWebviewMessage,
  ScheduleSaveResult,
  getVsCodeApi,
} from './vscodeApi';
import { createTranslator } from './i18n';
import {
  ActivityIcon,
  EyeIcon,
  LayersIcon,
  RefreshIcon,
  SlidersIcon,
  TerminalIcon,
  UsersIcon,
} from './components/Icons';
import { QuotaCard } from './components/QuotaCard';
import { CatalogView } from './views/CatalogView';
import { AccountsWakeupView } from './views/AccountsWakeupView';
import { SettingsView } from './views/SettingsView';

type TabId = 'quota' | 'catalog' | 'accounts' | 'settings';

function maskEmail(email: string, masked: boolean): string {
  if (!masked) {
    return email;
  }
  const [local, domain] = email.split('@');
  return domain ? `${local.slice(0, 2)}***@${domain}` : '***';
}

export function App() {
  const api = getVsCodeApi();
  const [state, setState] = useState<DashboardStatePayload | null>(null);
  const [activeTab, setActiveTab] = useState<TabId>('quota');
  const [toast, setToast] = useState<string | null>(null);
  const [scheduleSaveResult, setScheduleSaveResult] = useState<ScheduleSaveResult | null>(null);

  useEffect(() => {
    const onMessage = (event: MessageEvent<ExtensionToWebviewMessage>) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') {
        return;
      }
      if (msg.type === 'state') {
        setState(msg.payload);
      } else if (msg.type === 'scheduleSaveResult') {
        setScheduleSaveResult(msg);
      } else if (msg.type === 'toast') {
        setToast(msg.message);
        window.setTimeout(() => setToast(null), 4000);
      }
    };

    window.addEventListener('message', onMessage);
    api.postMessage({ type: 'ready' });
    return () => window.removeEventListener('message', onMessage);
  }, [api]);

  const updateConfig = <K extends keyof MonitorConfig>(key: K, value: MonitorConfig[K]) => {
    api.postMessage({ type: 'updateConfig', key, value });
  };

  const t = createTranslator(state?.locale ?? 'zh-tw');

  if (!state) {
    return (
      <main className="app-shell">
        <div className="empty-state">
          <ActivityIcon size={20} />
          <span>{t('status.connecting')}</span>
        </div>
      </main>
    );
  }

  const {
    snapshot,
    config,
    preferences,
    quotaChartStyle = 'segments',
    accounts,
    catalog,
    schedules,
    wakeupHistory,
    isRefreshing,
    isSigningIn,
  } = state;
  const isConnected = Boolean(snapshot?.isConnected);

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="topbar-left">
          <div className="brand">
            <ActivityIcon size={16} />
            <span>{t('brand.title')}</span>
          </div>
          <span className="status-pill">
            <span className={`status-dot ${isConnected ? 'online' : 'offline'}`} />
            <span>
              {isConnected
                ? config.quotaSource === 'local'
                  ? t('status.localOnline')
                  : t('status.authOnline')
                : t('status.offline')}
            </span>
          </span>
        </div>

        <nav className="tabs" role="tablist" aria-label={t('brand.title')}>
          <button
            type="button"
            role="tab"
            className="tab-btn"
            aria-selected={activeTab === 'quota'}
            onClick={() => setActiveTab('quota')}
          >
            <ActivityIcon size={13} />
            <span>{t('tab.quota')}</span>
          </button>
          <button
            type="button"
            role="tab"
            className="tab-btn"
            aria-selected={activeTab === 'catalog'}
            onClick={() => setActiveTab('catalog')}
          >
            <LayersIcon size={13} />
            <span>{t('tab.catalog')}</span>
          </button>
          <button
            type="button"
            role="tab"
            className="tab-btn"
            aria-selected={activeTab === 'accounts'}
            onClick={() => setActiveTab('accounts')}
          >
            <UsersIcon size={13} />
            <span>{t('tab.accounts')}</span>
          </button>
          <button
            type="button"
            role="tab"
            className="tab-btn"
            aria-selected={activeTab === 'settings'}
            onClick={() => setActiveTab('settings')}
          >
            <SlidersIcon size={13} />
            <span>{t('tab.settings')}</span>
          </button>
        </nav>

        <div className="topbar-actions">
          <select
            className="select"
            aria-label={t('settings.lang')}
            value={state.locale}
            onChange={(e) =>
              updateConfig(
                'language',
                (e.target as HTMLSelectElement).value as MonitorConfig['language'],
              )
            }
            style={{ padding: '4px 6px', fontSize: '12px' }}
          >
            <option value="zh-tw">繁體中文</option>
            <option value="zh-cn">简体中文</option>
            <option value="en">EN</option>
          </select>
          <button
            type="button"
            className="btn btn-icon"
            onClick={() => updateConfig('privacyMasked', !config.privacyMasked)}
            aria-label={config.privacyMasked ? t('btn.privacyOn') : t('btn.privacyOff')}
            title={config.privacyMasked ? t('btn.privacyOn') : t('btn.privacyOff')}
          >
            <EyeIcon masked={config.privacyMasked} />
          </button>
          <button
            type="button"
            className="btn btn-icon"
            onClick={() => api.postMessage({ type: 'openLogs' })}
            aria-label={t('btn.logs')}
            title={t('btn.logs')}
          >
            <TerminalIcon />
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={isRefreshing}
            onClick={() => api.postMessage({ type: 'refresh' })}
          >
            <RefreshIcon className={isRefreshing ? 'spinning' : undefined} />
            <span>{isRefreshing ? t('btn.syncing') : t('btn.refresh')}</span>
          </button>
        </div>
      </header>

      {/* Account Plan & Telemetry Summary Strip */}
      <section className="telemetry-strip plan-banner" aria-label={t('brand.title')}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '8px', width: '100%' }}>
          <div className="telemetry-metrics">
            <span className="metric-item">
              <span>{t('strip.account')}:</span>
              <span className="metric-value mono">
                {snapshot?.accountEmail
                  ? maskEmail(snapshot.accountEmail, config.privacyMasked)
                  : config.quotaSource === 'local'
                    ? t('strip.localProcess')
                    : t('strip.notSignedIn')}
              </span>
              {snapshot?.plan && (
                <span className={`tier-badge ${snapshot.plan.tierKind}`}>
                  {snapshot.plan.tierLabel}
                </span>
              )}
            </span>
            {config.showCredits && snapshot?.availableAICredits !== undefined && (
              <span className="metric-item tabular">
                <span>{t('strip.aiCredits')}:</span>
                <span className="metric-value">{snapshot.availableAICredits.toLocaleString()}</span>
              </span>
            )}
            {config.showCredits && snapshot?.promptCredits && (
              <span className="metric-item tabular">
                <span>{t('strip.promptCredits')}:</span>
                <span className="metric-value">
                  {snapshot.promptCredits.available.toLocaleString()} /{' '}
                  {snapshot.promptCredits.monthly.toLocaleString()} (
                  {snapshot.promptCredits.remainingPercentage}%)
                </span>
              </span>
            )}
            {isConnected && snapshot && (
              <span className="metric-item tabular">
                <span>{t('strip.unlockedModels')}:</span>
                <span className="metric-value">
                  {t('strip.modelsCount', { n: snapshot.allModels.length })}
                </span>
              </span>
            )}
          </div>
          <span className="metric-item mono" style={{ fontSize: '11px' }}>
            {snapshot?.timestampIso
              ? `${t('strip.updated')} ${new Date(snapshot.timestampIso).toLocaleTimeString(
                  state.locale === 'en' ? 'en-US' : state.locale === 'zh-cn' ? 'zh-CN' : 'zh-TW',
                )}`
              : t('strip.awaiting')}
          </span>
        </div>
        {snapshot?.plan && (
          <div className="plan-rule">
            {snapshot.plan.hasFiveHourRefresh ? t('plan.ruleDual') : t('plan.ruleWeeklyOnly')}
          </div>
        )}
      </section>

      {activeTab === 'quota' && (
        <>
          {!isConnected ? (
            <div className="empty-state">
              <strong>
                {config.quotaSource === 'authorized' && accounts.length === 0
                  ? t('welcome.title')
                  : t('offline.title')}
              </strong>
              <span>{snapshot?.errorMessage || t('offline.desc')}</span>
              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '8px', marginTop: '8px' }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={isSigningIn}
                  onClick={() => api.postMessage({ type: 'signInGoogle' })}
                >
                  {isSigningIn ? t('btn.signingIn') : t('btn.signInGoogle')}
                </button>
                {isSigningIn && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => api.postMessage({ type: 'cancelSignIn' })}
                  >
                    {t('btn.cancelSignIn')}
                  </button>
                )}
                <button
                  type="button"
                  className="btn"
                  onClick={() => api.postMessage({ type: 'refresh' })}
                >
                  {t('btn.retry')}
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    updateConfig(
                      'quotaSource',
                      config.quotaSource === 'local' ? 'authorized' : 'local',
                    )
                  }
                >
                  {config.quotaSource === 'local'
                    ? t('btn.switchToAuth')
                    : t('btn.switchToLocal')}
                </button>
              </div>
            </div>
          ) : snapshot && snapshot.groups.length > 0 ? (
            <section className="quota-dashboard" aria-label={t('tab.quota')}>
              <div className="quota-chart-toolbar">
                <div className="mode-switch" role="group" aria-label={t('chart.style')}>
                  {(['segments', 'arcs'] as const).map((style) => (
                    <button
                      key={style}
                      type="button"
                      className="mode-btn"
                      aria-pressed={quotaChartStyle === style}
                      onClick={() => api.postMessage({ type: 'setQuotaChartStyle', style })}
                    >
                      {t(`chart.${style}`)}
                    </button>
                  ))}
                </div>
              </div>
              <div className="quota-grid">
                {snapshot.groups.map((group) => (
                  <QuotaCard
                    key={group.groupId}
                    group={group}
                    plan={snapshot.plan}
                    chartStyle={quotaChartStyle}
                    isPinned={preferences.pinnedGroups.includes(group.groupId)}
                    warningThreshold={config.warningThreshold}
                    criticalThreshold={config.criticalThreshold}
                    locale={state.locale}
                    t={t}
                    onTogglePin={(groupId) => api.postMessage({ type: 'togglePinGroup', groupId })}
                  />
                ))}
              </div>
            </section>
          ) : (
            <div className="empty-state">
              <span>{t('empty.noGroups')}</span>
            </div>
          )}
        </>
      )}

      {activeTab === 'catalog' && (
        <CatalogView
          catalog={catalog}
          activeModels={snapshot?.allModels ?? []}
          plan={snapshot?.plan}
          groups={snapshot?.groups ?? []}
          locale={state.locale}
          t={t}
          onSyncCatalog={() => api.postMessage({ type: 'syncCatalog' })}
        />
      )}

      {activeTab === 'accounts' && (
        <AccountsWakeupView
          accounts={accounts}
          schedules={schedules}
          wakeupHistory={wakeupHistory ?? []}
          activeModels={snapshot?.allModels ?? []}
          groups={snapshot?.groups ?? []}
          privacyMasked={config.privacyMasked}
          isSigningIn={isSigningIn}
          locale={state.locale}
          t={t}
          onSignInGoogle={() => api.postMessage({ type: 'signInGoogle' })}
          onAddAccount={(email, accessToken, label) =>
            api.postMessage({ type: 'addAccount', email, accessToken, label })
          }
          onSwitchAccount={(email) => api.postMessage({ type: 'switchAccount', email })}
          onRemoveAccount={(email) => api.postMessage({ type: 'removeAccount', email })}
          scheduleSaveResult={scheduleSaveResult}
          onSaveSchedule={(schedule, requestId) => api.postMessage({ type: 'saveSchedule', schedule, requestId })}
          onDeleteSchedule={(id) => api.postMessage({ type: 'deleteSchedule', id })}
          onTriggerSchedule={(id) => api.postMessage({ type: 'triggerSchedule', id })}
          onClearHistory={() => api.postMessage({ type: 'clearWakeupHistory' })}
        />
      )}

      {activeTab === 'settings' && (
        <SettingsView
          config={config}
          diagnostics={snapshot?.diagnostics}
          t={t}
          onUpdateConfig={updateConfig}
        />
      )}

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </main>
  );
}
