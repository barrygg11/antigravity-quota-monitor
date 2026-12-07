import { useState } from 'preact/hooks';
import type {
  AccountProfile,
  ModelQuotaInfo,
  QuotaGroup,
  WakeupHistoryEntry,
  WakeupSchedule,
} from '../../../src/core/types';
import type { WebviewLocale } from '../i18n';
import type { ScheduleSaveResult } from '../vscodeApi';
import { ChevronIcon } from '../components/Icons';
import { WakeupManager } from '../components/WakeupManager';

interface AccountsWakeupViewProps {
  accounts: AccountProfile[];
  schedules: WakeupSchedule[];
  wakeupHistory: WakeupHistoryEntry[];
  activeModels: ModelQuotaInfo[];
  groups: QuotaGroup[];
  privacyMasked: boolean;
  isSigningIn: boolean;
  locale: WebviewLocale;
  t: (key: string, params?: Record<string, string | number>) => string;
  onSignInGoogle: () => void;
  onAddAccount: (email: string, accessToken: string, label?: string) => void;
  onSwitchAccount: (email: string) => void;
  onRemoveAccount: (email: string) => void;
  scheduleSaveResult: ScheduleSaveResult | null;
  onSaveSchedule: (schedule: WakeupSchedule, requestId?: string) => void;
  onDeleteSchedule: (id: string) => void;
  onTriggerSchedule: (id?: string) => void;
  onClearHistory: () => void;
}

function mask(email: string, enabled: boolean): string {
  if (!enabled) {
    return email;
  }
  const [local, domain] = email.split('@');
  return domain ? `${local.slice(0, 2)}***@${domain}` : '***';
}

export function AccountsWakeupView({
  accounts,
  schedules,
  wakeupHistory,
  activeModels,
  groups,
  privacyMasked,
  isSigningIn,
  locale,
  t,
  onSignInGoogle,
  onAddAccount,
  onSwitchAccount,
  onRemoveAccount,
  scheduleSaveResult,
  onSaveSchedule,
  onDeleteSchedule,
  onTriggerSchedule,
  onClearHistory,
}: AccountsWakeupViewProps) {
  const [showManual, setShowManual] = useState(false);
  const [email, setEmail] = useState('');
  const [token, setToken] = useState('');
  const [label, setLabel] = useState('');

  const handleAddAccount = (e: Event) => {
    e.preventDefault();
    if (!email.trim() || !token.trim()) {
      return;
    }
    onAddAccount(email.trim(), token.trim(), label.trim() || undefined);
    setEmail('');
    setToken('');
    setLabel('');
  };

  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      {/* Authorized Google Accounts */}
      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">{t('accounts.title')}</h3>
            <div className="card-subtitle">{t('accounts.subtitle')}</div>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            disabled={isSigningIn}
            onClick={onSignInGoogle}
          >
            <span>{isSigningIn ? t('btn.signingIn') : t('btn.signInGoogle')}</span>
          </button>
        </div>

        {accounts.length === 0 ? (
          <div className="empty-state">
            <span>{t('accounts.empty')}</span>
            <button
              type="button"
              className="btn btn-primary"
              disabled={isSigningIn}
              onClick={onSignInGoogle}
            >
              <span>{isSigningIn ? t('btn.signingIn') : t('btn.signInGoogle')}</span>
            </button>
          </div>
        ) : (
          <div className="model-rows">
            {accounts.map((acc) => (
              <div className="model-row" key={acc.email}>
                <div className="model-info">
                  <span className="model-name">
                    {mask(acc.email, privacyMasked)}
                    {acc.tier && (
                      <span
                        className={`tier-badge ${acc.tierKind || 'free'}`}
                        style={{ marginLeft: '8px' }}
                      >
                        {acc.tier}
                      </span>
                    )}
                    {acc.isActive && (
                      <span
                        className="chip"
                        style={{
                          marginLeft: '8px',
                          borderColor: 'var(--status-healthy)',
                          color: 'var(--status-healthy)',
                        }}
                      >
                        {t('accounts.active')}
                      </span>
                    )}
                  </span>
                  {acc.label && <span className="card-subtitle">{acc.label}</span>}
                </div>
                <div style={{ display: 'flex', gap: '6px' }}>
                  {!acc.isActive && (
                    <button type="button" className="btn" onClick={() => onSwitchAccount(acc.email)}>
                      {t('accounts.switch')}
                    </button>
                  )}
                  <button type="button" className="btn" onClick={() => onRemoveAccount(acc.email)}>
                    {t('accounts.remove')}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div style={{ paddingTop: '6px', borderTop: '1px solid var(--border-subtle)' }}>
          <button
            type="button"
            className="models-toggle"
            onClick={() => setShowManual((v) => !v)}
            aria-expanded={showManual}
          >
            <ChevronIcon open={showManual} />
            <span>{t('accounts.manualToggle')}</span>
          </button>

          {showManual && (
            <form onSubmit={handleAddAccount} className="form-grid" style={{ marginTop: '10px' }}>
              <div className="field">
                <label htmlFor="acc-email">{t('accounts.email')}</label>
                <input
                  id="acc-email"
                  className="input"
                  type="email"
                  placeholder="developer@gmail.com"
                  value={email}
                  onInput={(e) => setEmail((e.target as HTMLInputElement).value)}
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="acc-token">{t('accounts.token')}</label>
                <input
                  id="acc-token"
                  className="input"
                  type="password"
                  placeholder="ya29...."
                  value={token}
                  onInput={(e) => setToken((e.target as HTMLInputElement).value)}
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="acc-label">{t('accounts.label')}</label>
                <input
                  id="acc-label"
                  className="input"
                  type="text"
                  value={label}
                  onInput={(e) => setLabel((e.target as HTMLInputElement).value)}
                />
              </div>
              <div className="field" style={{ justifyContent: 'flex-end' }}>
                <button type="submit" className="btn">
                  {t('accounts.saveManual')}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>

      {/* Auto Wake-up Scheduler */}
      <WakeupManager
        schedules={schedules}
        wakeupHistory={wakeupHistory}
        accounts={accounts}
        activeModels={activeModels}
        groups={groups}
        privacyMasked={privacyMasked}
        locale={locale}
        t={t}
        scheduleSaveResult={scheduleSaveResult}
        onSaveSchedule={onSaveSchedule}
        onDeleteSchedule={onDeleteSchedule}
        onTriggerSchedule={onTriggerSchedule}
        onClearHistory={onClearHistory}
      />
    </section>
  );
}
