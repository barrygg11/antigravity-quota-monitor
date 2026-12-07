import { useState } from 'preact/hooks';
import type {
  AccountPlanInfo,
  QuotaChartStyle,
  QuotaGroup,
  QuotaHealthLevel,
  QuotaWindow,
} from '../../../src/core/types';
import type { WebviewLocale } from '../i18n';
import { ChevronIcon, PinIcon } from './Icons';
import { QuotaDial } from './QuotaDial';
import { Sparkline } from './Sparkline';

interface QuotaCardProps {
  group: QuotaGroup;
  plan?: AccountPlanInfo;
  chartStyle: QuotaChartStyle;
  isPinned: boolean;
  warningThreshold: number;
  criticalThreshold: number;
  locale: WebviewLocale;
  t: (key: string, params?: Record<string, string | number>) => string;
  onTogglePin: (groupId: string) => void;
}

function localizedWindowLabel(
  win: QuotaWindow,
  t: (key: string, params?: Record<string, string | number>) => string,
): string {
  switch (win.windowKind) {
    case 'fiveHour':
      return t('window.fiveHour');
    case 'weekly':
      return t('window.weekly');
    case 'daily':
      return t('window.daily');
    default:
      return win.windowName || t('window.other');
  }
}

function localizePoolName(
  rawName: string,
  t: (key: string, params?: Record<string, string | number>) => string,
): string {
  const lower = rawName.trim().toLowerCase();
  if (lower === 'gemini models' || lower === 'gemini') {
    return t('pool.gemini');
  }
  if (lower === 'claude and gpt models' || lower === 'claude & gpt models') {
    return t('pool.thirdParty');
  }
  if (lower === 'gemini 4 argon') {
    return t('pool.argon');
  }
  return rawName;
}

function formatDurationLocalized(
  ms: number,
  locale: WebviewLocale,
  t: (key: string) => string,
): string {
  if (!Number.isFinite(ms) || ms <= 0) {
    return t('time.ready');
  }
  const totalMinutes = Math.floor(ms / 60_000);
  if (totalMinutes < 1) {
    return locale === 'en' ? '< 1m' : locale === 'zh-cn' ? '不到 1 分钟' : '不到 1 分鐘';
  }
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;

  if (locale === 'en') {
    if (days > 0) {
      return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
    }
    if (hours > 0) {
      return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
    }
    return `${minutes}m`;
  }

  const hUnit = locale === 'zh-cn' ? '小时' : '小時';
  if (days > 0) {
    return hours > 0 ? `${days} 天 ${hours} ${hUnit}` : `${days} 天`;
  }
  if (hours > 0) {
    return minutes > 0 ? `${hours} ${hUnit} ${minutes} 分` : `${hours} ${hUnit}`;
  }
  return `${minutes} ${locale === 'zh-cn' ? '分钟' : '分鐘'}`;
}

function formatResetClockLocalized(
  resetIso: string | null,
  t: (key: string) => string,
): string | null {
  if (!resetIso) {
    return null;
  }
  const d = new Date(resetIso);
  if (Number.isNaN(d.getTime())) {
    return null;
  }
  const now = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startTarget = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startTarget - startToday) / 86_400_000);

  if (diffDays === 0) {
    return `${t('card.today')} ${hh}:${mm}`;
  }
  if (diffDays === 1) {
    return `${t('card.tomorrow')} ${hh}:${mm}`;
  }
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${month}/${day} ${hh}:${mm}`;
}

export function QuotaCard({
  group,
  plan,
  chartStyle,
  isPinned,
  warningThreshold,
  criticalThreshold,
  locale,
  t,
  onTogglePin,
}: QuotaCardProps) {
  const [expanded, setExpanded] = useState(group.models.length <= 4);
  const displayGroupName = localizePoolName(group.groupName, t);
  const colon = locale === 'en' ? ': ' : '：';

  const poolSubtitle = !group.providerGroup
    ? t('card.officialGroup')
    : group.providerGroup.includes('gemini')
      ? t('card.sharedGeminiPool')
      : t('card.shared3pPool');

  const isFullQuota = group.remainingPercentage >= 100 && !group.weeklyLocked;

  const bottleneckText = isFullQuota
    ? t('bottleneck.full')
    : group.bottleneck === 'weeklyLocked'
      ? t('bottleneck.weeklyLocked')
      : group.bottleneck === 'weekly'
        ? t('bottleneck.weekly')
        : group.bottleneck === 'fiveHour'
          ? t('bottleneck.fiveHour')
          : group.bottleneck === 'single'
            ? t('bottleneck.single')
            : null;

  const bottleneckClass =
    group.bottleneck === 'weeklyLocked'
      ? 'bottleneck-badge locked'
      : group.bottleneck === 'weekly'
        ? 'bottleneck-badge weekly'
        : 'bottleneck-badge';

  const nowMs = Date.now();
  const heroResetClock = formatResetClockLocalized(group.resetTimeIso, t);
  const heroPrimaryWin =
    group.quotaWindows.find((w) => w.resetTimeIso === group.resetTimeIso && w.resetTimeValid) ??
    group.quotaWindows.find((w) => w.resetTimeValid);
  const heroLiveMs = heroPrimaryWin?.resetTimeIso
    ? Math.max(0, Date.parse(heroPrimaryWin.resetTimeIso) - nowMs)
    : 0;
  const heroDelta =
    heroPrimaryWin && heroLiveMs > 0
      ? formatDurationLocalized(heroLiveMs, locale, t)
      : null;

  const showUnreportedWeeklyRow = Boolean(plan?.hasWeeklyCap && !group.quotaWindows.some((win) => win.windowKind === 'weekly'));
  const windows = group.quotaWindows.map((win) => {
    const { remainingPercentage } = win;
    const level: QuotaHealthLevel = remainingPercentage <= 0
      ? 'exhausted'
      : remainingPercentage <= criticalThreshold
        ? 'critical'
        : remainingPercentage <= warningThreshold
          ? 'warning'
          : 'healthy';

    const clockLabel = formatResetClockLocalized(win.resetTimeIso, t);
    const liveMs = win.resetTimeIso ? Math.max(0, Date.parse(win.resetTimeIso) - nowMs) : 0;
    const deltaLabel = win.resetTimeValid && liveMs > 0
      ? formatDurationLocalized(liveMs, locale, t)
      : null;
    const timeAndCountdown = clockLabel && deltaLabel && (win.windowKind === 'fiveHour' || win.windowKind === 'weekly')
      ? t(win.windowKind === 'fiveHour' ? 'chart.fiveHourRefill' : 'chart.weeklyResetCountdown', {
        time: clockLabel,
        duration: deltaLabel,
      })
      : null;

    return { win, remainingPercentage, level, label: localizedWindowLabel(win, t), clockLabel, deltaLabel, timeAndCountdown };
  });
  const outerArc = chartStyle === 'arcs'
    ? windows.find(({ win }) => win.windowKind === 'fiveHour') ?? windows[0]
    : undefined;
  const compactFiveHour = outerArc?.win.windowKind === 'fiveHour';
  const innerArc = outerArc && windows.find((window) => (
    window !== outerArc && window.win.windowKind === 'weekly'
  ));
  const weeklyClock = innerArc?.win.resetTimeValid ? innerArc.clockLabel : null;
  const weeklyReading = innerArc && {
    remainingPercentage: innerArc.remainingPercentage,
    level: innerArc.level,
    label: t('chart.weeklyRemaining'),
    resetLabel: innerArc.timeAndCountdown ?? (weeklyClock
      ? t('chart.weeklyReset', { time: weeklyClock })
      : t(innerArc.remainingPercentage >= 100 ? 'card.fullStandbyHint' : 'chart.weeklyResetUnavailable')),
  };

  return (
    <article className="card">
      <div className="card-header">
        <div>
          <h3 className="card-title">{displayGroupName}</h3>
          <div className="card-subtitle">
            {group.models.length} {group.models.length === 1 ? t('card.model') : t('card.models')} ·{' '}
            {poolSubtitle}
          </div>
        </div>
        <button
          type="button"
          className="btn btn-icon"
          onClick={() => onTogglePin(group.groupId)}
          aria-label={isPinned ? t('card.unpin') : t('card.pin')}
          title={isPinned ? t('card.unpin') : t('card.pin')}
          style={isPinned ? { borderColor: 'var(--accent)', color: 'var(--accent)' } : undefined}
        >
          <PinIcon filled={isPinned} />
        </button>
      </div>

      <div className={`quota-hero${outerArc ? ' quota-hero-dial' : ''}`}>
        {outerArc && (
          <QuotaDial
            outer={outerArc}
            inner={weeklyReading}
            remainingPercentage={group.remainingPercentage}
            availableLabel={t('chart.available')}
          />
        )}
        <div className="quota-summary">
          {!outerArc && (
            <div className={`quota-pct tabular ${group.healthLevel}`}>
              {group.remainingPercentage}%
            </div>
          )}
          {bottleneckText && (
            <span
              className={bottleneckClass}
              style={
                isFullQuota
                  ? {
                      borderColor: 'rgba(16, 185, 129, 0.45)',
                      background: 'var(--status-healthy-bg)',
                      color: 'var(--status-healthy)',
                    }
                  : undefined
              }
            >
              {bottleneckText}
            </span>
          )}
        </div>
        {chartStyle === 'arcs' && !compactFiveHour && (
          <div className="quota-reset tabular">
            {heroResetClock && heroDelta ? (
              <>
                <div style={{ color: 'var(--text-primary)', fontWeight: 500 }}>
                  {t('card.resetsIn')}{colon}{heroResetClock}
                </div>
                <div style={{ fontSize: '11px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                  {heroDelta}
                </div>
              </>
            ) : (
              <>
                <div style={{ color: 'var(--text-primary)', fontWeight: 500 }}>
                  {t('card.fullStandby')}
                </div>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
                  {t('card.fullStandbyHint')}
                </div>
              </>
            )}
          </div>
        )}
      </div>

      <div className="windows-list">
        {windows.filter((window) => window !== innerArc).map((window) => {
          const { win, label, level, remainingPercentage, clockLabel, deltaLabel, timeAndCountdown } = window;
          const isOuterArc = window === outerArc;
          const isCompact = isOuterArc && compactFiveHour;
          const combinedTiming = (isCompact || chartStyle === 'segments') ? timeAndCountdown : null;
          const isConstrained =
            !isFullQuota &&
            ((group.bottleneck === 'fiveHour' && win.windowKind === 'fiveHour') ||
              ((group.bottleneck === 'weekly' || group.bottleneck === 'weeklyLocked') &&
                win.windowKind === 'weekly'));

          const timingLabel = combinedTiming ?? (
            deltaLabel
              ? win.windowKind === 'fiveHour'
                ? t('window.refillIn', { t: deltaLabel })
                : t('window.resetIn', { t: deltaLabel })
              : win.remainingPercentage >= 100
                ? locale === 'en'
                  ? `${t('card.fullStandby')} (${t('card.fullStandbyHint')})`
                  : `${t('card.fullStandby')}（${t('card.fullStandbyHint')}）`
                : t('time.ready')
          );

          return (
            <div className={`window-card ${isConstrained ? 'constrained' : ''}`} key={win.windowId}>
              <div className={`window-meta tabular${isCompact ? ' window-meta-compact' : ''}`}>
                <span className="window-label">
                  {isOuterArc && (
                    <span className="window-arc-key">
                      <span className={`quota-mark arc-key-mark ${level}`} aria-hidden="true" />
                      {t('chart.outer')} ·
                    </span>
                  )}
                  {label}
                </span>
                <span className="mono window-label">{remainingPercentage}%</span>
                {isCompact && (
                  <span className="window-compact-timing">{timingLabel}</span>
                )}
              </div>
              {!isOuterArc && (
                <div
                  className="progress-track"
                  role="progressbar"
                  aria-label={label}
                  aria-valuenow={remainingPercentage}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div className={`progress-fill quota-mark ${level}`} style={{ width: `${remainingPercentage}%` }} />
                </div>
              )}
              {!isCompact && (
                <div className="window-meta tabular" style={{ fontSize: '11px' }}>
                  <span>{timingLabel}</span>
                  {!combinedTiming && clockLabel && <span className="mono">{clockLabel}</span>}
                </div>
              )}
            </div>
          );
        })}

        {showUnreportedWeeklyRow && (
          <div className="window-card" style={{ opacity: 0.78 }}>
            <div className="window-meta tabular">
              <span style={{ fontWeight: 600, color: 'var(--text-secondary)' }}>
                {t('window.weekly')}
              </span>
              <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                {t('card.weeklyUnreported')}
              </span>
            </div>
          </div>
        )}
      </div>

      {group.burnRate && group.burnRate.sampleCount >= 2 && (
        <div className="burn-row">
          <div className="tabular">
            {group.burnRate.ratePerHour > 0 ? (
              <span className={group.burnRate.willExhaustBeforeReset ? 'burn-alert' : undefined}>
                -{group.burnRate.ratePerHour}%/hr
                {group.burnRate.estimatedHoursRemaining !== null
                  ? ` · ~${group.burnRate.estimatedHoursRemaining}h ${t('card.left')}`
                  : ''}
              </span>
            ) : (
              <span>{t('card.stableUsage')}</span>
            )}
          </div>
          {group.historyPoints && group.historyPoints.length >= 2 && (
            <Sparkline points={group.historyPoints} health={group.healthLevel} />
          )}
        </div>
      )}

      {group.models.length > 0 && (
        <div>
          <button
            type="button"
            className="models-toggle"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
          >
            <ChevronIcon open={expanded} />
            <span>
              {expanded
                ? t('card.hideModels')
                : t('card.showModels', { n: group.models.length })}
            </span>
          </button>

          {expanded && (
            <div className="model-rows">
              {group.models.map((m) => (
                <div className="model-row" key={m.modelId}>
                  <div className="model-info">
                    <span className="model-name" title={m.modelId}>
                      {m.label}
                    </span>
                    <div className="cap-chips">
                      {m.capabilities.contextWindow && (
                        <span className="chip mono">
                          {m.capabilities.contextWindow >= 1_000_000
                            ? `${Math.round(m.capabilities.contextWindow / 1_000_000)}M`
                            : `${Math.round(m.capabilities.contextWindow / 1024)}K`}{' '}
                          {t('cap.ctxSuffix')}
                        </span>
                      )}
                      {m.capabilities.supportsThinking && (
                        <span className="chip">{t('cap.thinking')}</span>
                      )}
                      {m.capabilities.supportsImages && (
                        <span className="chip">{t('cap.vision')}</span>
                      )}
                      {m.capabilities.supportsComputerUse && (
                        <span className="chip">{t('cap.computerUse')}</span>
                      )}
                    </div>
                  </div>
                  <span className="mono" style={{ fontWeight: 600 }}>
                    {m.remainingPercentage}%
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </article>
  );
}
