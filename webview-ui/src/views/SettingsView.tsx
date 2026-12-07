import { useState } from 'preact/hooks';
import type { MonitorConfig, SanitizedDiagnostics } from '../../../src/core/types';

interface SettingsViewProps {
  config: MonitorConfig;
  diagnostics?: SanitizedDiagnostics;
  t: (key: string, params?: Record<string, string | number>) => string;
  onUpdateConfig: <K extends keyof MonitorConfig>(key: K, value: MonitorConfig[K]) => void;
}

export function SettingsView({ config, diagnostics, t, onUpdateConfig }: SettingsViewProps) {
  const [copied, setCopied] = useState(false);

  const diagJson = diagnostics ? JSON.stringify(diagnostics, null, 2) : null;

  const handleCopyDiag = async () => {
    if (!diagJson) {
      return;
    }
    try {
      await navigator.clipboard.writeText(diagJson);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked in restricted context
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <section className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">{t('settings.title')}</h3>
            <div className="card-subtitle">{t('settings.subtitle')}</div>
          </div>
        </div>

        <div className="form-grid">
          <div className="field">
            <label htmlFor="cfg-source">{t('settings.source')}</label>
            <select
              id="cfg-source"
              className="select"
              value={config.quotaSource}
              onChange={(e) =>
                onUpdateConfig(
                  'quotaSource',
                  (e.target as HTMLSelectElement).value as MonitorConfig['quotaSource'],
                )
              }
            >
              <option value="authorized">{t('settings.sourceAuth')}</option>
              <option value="local">{t('settings.sourceLocal')}</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="cfg-sb">{t('settings.sbFormat')}</label>
            <select
              id="cfg-sb"
              className="select"
              value={config.statusBarFormat}
              onChange={(e) =>
                onUpdateConfig(
                  'statusBarFormat',
                  (e.target as HTMLSelectElement).value as MonitorConfig['statusBarFormat'],
                )
              }
            >
              <option value="standard">{t('settings.sbStandard')}</option>
              <option value="namePercent">{t('settings.sbNamePct')}</option>
              <option value="compact">{t('settings.sbCompact')}</option>
              <option value="percent">{t('settings.sbPercent')}</option>
              <option value="dot">{t('settings.sbDot')}</option>
              <option value="icon">{t('settings.sbIcon')}</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="cfg-interval">{t('settings.interval')}</label>
            <input
              id="cfg-interval"
              type="number"
              min={15}
              max={3600}
              className="input mono"
              value={config.refreshInterval}
              onChange={(e) =>
                onUpdateConfig(
                  'refreshInterval',
                  Math.max(15, Number((e.target as HTMLInputElement).value) || 120),
                )
              }
            />
          </div>

          <div className="field">
            <label htmlFor="cfg-warn">{t('settings.warn')}</label>
            <input
              id="cfg-warn"
              type="number"
              min={5}
              max={80}
              className="input mono"
              value={config.warningThreshold}
              onChange={(e) =>
                onUpdateConfig('warningThreshold', Number((e.target as HTMLInputElement).value) || 30)
              }
            />
          </div>

          <div className="field">
            <label htmlFor="cfg-crit">{t('settings.crit')}</label>
            <input
              id="cfg-crit"
              type="number"
              min={1}
              max={50}
              className="input mono"
              value={config.criticalThreshold}
              onChange={(e) =>
                onUpdateConfig('criticalThreshold', Number((e.target as HTMLInputElement).value) || 10)
              }
            />
          </div>

          <div className="field">
            <label htmlFor="cfg-lang">{t('settings.lang')}</label>
            <select
              id="cfg-lang"
              className="select"
              value={config.language}
              onChange={(e) =>
                onUpdateConfig(
                  'language',
                  (e.target as HTMLSelectElement).value as MonitorConfig['language'],
                )
              }
            >
              <option value="zh-tw">繁體中文</option>
              <option value="zh-cn">简体中文</option>
              <option value="en">English</option>
              <option value="auto">{t('settings.langAuto')}</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="cfg-display">{t('settings.displayMode')}</label>
            <select
              id="cfg-display"
              className="select"
              value={config.displayMode}
              onChange={(e) =>
                onUpdateConfig(
                  'displayMode',
                  (e.target as HTMLSelectElement).value as MonitorConfig['displayMode'],
                )
              }
            >
              <option value="webview">{t('settings.displayWebview')}</option>
              <option value="quickpick">{t('settings.displayQuickPick')}</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="cfg-credits">{t('settings.showCredits')}</label>
            <select
              id="cfg-credits"
              className="select"
              value={String(config.showCredits)}
              onChange={(e) =>
                onUpdateConfig('showCredits', (e.target as HTMLSelectElement).value === 'true')
              }
            >
              <option value="true">{t('settings.enabled')}</option>
              <option value="false">{t('settings.hidden')}</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="cfg-notify">{t('settings.notify')}</label>
            <select
              id="cfg-notify"
              className="select"
              value={String(config.notificationEnabled)}
              onChange={(e) =>
                onUpdateConfig('notificationEnabled', (e.target as HTMLSelectElement).value === 'true')
              }
            >
              <option value="true">{t('settings.enabled')}</option>
              <option value="false">{t('settings.muted')}</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="cfg-loglevel">{t('settings.logLevel')}</label>
            <select
              id="cfg-loglevel"
              className="select"
              value={config.logLevel}
              onChange={(e) =>
                onUpdateConfig(
                  'logLevel',
                  (e.target as HTMLSelectElement).value as MonitorConfig['logLevel'],
                )
              }
            >
              <option value="debug">Debug</option>
              <option value="info">Info</option>
              <option value="warn">Warn</option>
              <option value="error">Error</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="cfg-apikey">{t('settings.apiKey')}</label>
            <input
              id="cfg-apikey"
              type="password"
              className="input mono"
              placeholder="AIza..."
              value={config.geminiApiKey}
              onChange={(e) => onUpdateConfig('geminiApiKey', (e.target as HTMLInputElement).value)}
            />
          </div>
        </div>
      </section>

      {/* Sanitized API Diagnostics Inspector */}
      <section className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">{t('settings.diagTitle')}</h3>
            <div className="card-subtitle">{t('settings.diagSubtitle')}</div>
          </div>
          {diagJson && (
            <button type="button" className="btn" onClick={() => void handleCopyDiag()}>
              {copied ? t('settings.diagCopied') : t('settings.diagCopy')}
            </button>
          )}
        </div>
        {diagJson ? (
          <pre className="diag-pre">{diagJson}</pre>
        ) : (
          <div className="card-subtitle">{t('settings.diagEmpty')}</div>
        )}
      </section>
    </div>
  );
}
