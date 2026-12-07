import { useState } from 'preact/hooks';
import type {
  AccountPlanInfo,
  GeminiModelSpec,
  ModelFamily,
  ModelPowerLevel,
  ModelQuotaInfo,
  QuotaGroup,
} from '../../../src/core/types';
import type { WebviewLocale } from '../i18n';
import { RefreshIcon } from '../components/Icons';

interface CatalogViewProps {
  catalog: GeminiModelSpec[];
  activeModels: ModelQuotaInfo[];
  plan?: AccountPlanInfo;
  groups: QuotaGroup[];
  locale: WebviewLocale;
  t: (key: string, params?: Record<string, string | number>) => string;
  onSyncCatalog: () => void;
}

type CatalogFilter = 'authorized' | 'all' | ModelFamily;
type LevelFilter = 'all' | ModelPowerLevel;

export function CatalogView({
  catalog,
  activeModels,
  plan,
  groups,
  locale,
  t,
  onSyncCatalog,
}: CatalogViewProps) {
  const [filter, setFilter] = useState<CatalogFilter>(
    activeModels.length > 0 ? 'authorized' : 'all',
  );
  const [levelFilter, setLevelFilter] = useState<LevelFilter>('all');

  const activeBySpecId = new Map<string, ModelQuotaInfo[]>();
  const unmatchedLiveModels: ModelQuotaInfo[] = [];

  for (const m of activeModels) {
    if (m.catalogId) {
      const key = m.catalogId.toLowerCase();
      const list = activeBySpecId.get(key) ?? [];
      list.push(m);
      activeBySpecId.set(key, list);
    } else {
      unmatchedLiveModels.push(m);
    }
  }

  // Locate live Gemini main pool remaining % for plan-entitled shared-pool models (e.g. Carbon / Neon),
  // excluding dedicated Argon pools so Carbon/Neon map strictly to the shared Gemini pool.
  const geminiPool = groups.find(
    (g) =>
      !/argon/i.test(`${g.groupId} ${g.groupName}`) &&
      (g.family === 'gemini-4' ||
        g.family === 'gemini-3.8' ||
        g.family === 'gemini-3.5' ||
        /gemini/i.test(g.groupName)),
  );
  const thirdPartyPool = groups.find(
    (g) => g.family === 'claude' || g.family === 'openai' || /claude|gpt|3p/i.test(g.groupName),
  );

  const dynamicSpecs: GeminiModelSpec[] = unmatchedLiveModels.map((m, idx) => ({
    id: m.modelId,
    displayName: m.label,
    family: m.family,
    tier: 'workhorse',
    rank: 50 + idx,
    powerLevel: 'medium',
    useCase: {
      'zh-tw': 'API 即時模型',
      'zh-cn': 'API 实时模型',
      en: 'Live API Model',
    },
    role: t('catalog.liveRoleFallback'),
    capabilities: m.capabilities,
  }));

  // Sort strictly by power rank (#1 highest -> lower)
  const fullCatalog = [...catalog, ...dynamicSpecs].sort((a, b) => a.rank - b.rank);

  const getMatches = (spec: GeminiModelSpec): ModelQuotaInfo[] =>
    activeBySpecId.get(spec.id.toLowerCase()) ??
    unmatchedLiveModels.filter((m) => m.modelId === spec.id);

  const getAccessStatus = (
    spec: GeminiModelSpec,
  ):
    | { kind: 'live'; pct: number; liveLabel: string }
    | { kind: 'sharedPool'; pct: number | null }
    | { kind: 'apiOnly' }
    | { kind: 'locked' } => {
    const matches = getMatches(spec);
    if (matches.length > 0) {
      const pct = Math.min(...matches.map((m) => m.remainingPercentage));
      return { kind: 'live', pct, liveLabel: matches[0].label };
    }
    if (
      !spec.deprecated &&
      plan &&
      spec.includedInPlans?.includes(plan.tierKind)
    ) {
      const pool = spec.sharedPool === '3p' ? thirdPartyPool : geminiPool;
      return { kind: 'sharedPool', pct: pool ? pool.remainingPercentage : null };
    }
    if (spec.powerLevel === 'specialized') {
      return { kind: 'apiOnly' };
    }
    return { kind: 'locked' };
  };

  const isAvailableOnAccount = (spec: GeminiModelSpec): boolean => {
    const st = getAccessStatus(spec);
    return st.kind === 'live' || st.kind === 'sharedPool';
  };

  const authorizedCount = fullCatalog.filter(isAvailableOnAccount).length;

  const familyFilters: Array<{ id: CatalogFilter; label: string }> = [
    { id: 'authorized', label: `${t('catalog.authorized')} (${authorizedCount})` },
    { id: 'all', label: t('catalog.all') },
    { id: 'gemini-4', label: t('catalog.gemini4') },
    { id: 'claude', label: t('catalog.claude') },
    { id: 'gemini-3.8', label: t('catalog.gemini38') },
    { id: 'gemini-3.5', label: t('catalog.gemini35') },
    { id: 'gemini-specialized', label: t('catalog.specialized') },
  ];

  const levelFilters: Array<{ id: LevelFilter; label: string }> = [
    { id: 'all', label: t('level.all') },
    { id: 'high', label: t('level.high') },
    { id: 'medium', label: t('level.medium') },
    { id: 'low', label: t('level.low') },
    { id: 'specialized', label: t('level.specialized') },
  ];

  const filtered = fullCatalog.filter((spec) => {
    const matchesFamily =
      filter === 'all'
        ? true
        : filter === 'authorized'
          ? isAvailableOnAccount(spec)
          : spec.family === filter;
    const matchesLevel = levelFilter === 'all' || spec.powerLevel === levelFilter;
    return matchesFamily && matchesLevel;
  });

  const levelLabel = (lvl: ModelPowerLevel): string => {
    switch (lvl) {
      case 'high':
        return t('level.high');
      case 'medium':
        return t('level.medium');
      case 'low':
        return t('level.low');
      case 'specialized':
        return t('level.specialized');
    }
  };

  let displayRank = 0;

  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      <div className="filter-bar">
        <div className="pill-group" role="group" aria-label={t('catalog.all')}>
          {familyFilters.map((f) => (
            <button
              key={f.id}
              type="button"
              className={`filter-pill ${filter === f.id ? 'active' : ''}`}
              onClick={() => setFilter(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>
        <button type="button" className="btn" onClick={onSyncCatalog}>
          <RefreshIcon />
          <span>{t('catalog.syncLive')}</span>
        </button>
      </div>

      {/* High / Medium / Low / Specialized Tier Filter */}
      <div className="pill-group" role="group" aria-label={t('level.all')}>
        {levelFilters.map((lf) => (
          <button
            key={lf.id}
            type="button"
            className={`filter-pill ${levelFilter === lf.id ? 'active' : ''}`}
            onClick={() => setLevelFilter(lf.id)}
          >
            {lf.label}
          </button>
        ))}
      </div>

      <div className="plan-rule" style={{ padding: '2px 4px' }}>
        {t('catalog.poolNote')}
      </div>

      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>{t('catalog.colRank')}</th>
              <th>{t('catalog.colLevel')}</th>
              <th>{t('catalog.colModel')}</th>
              <th>{t('catalog.colAccess')}</th>
              <th>{t('catalog.colUseCase')}</th>
              <th>{t('catalog.colContext')}</th>
              <th>{t('catalog.colCaps')}</th>
              <th>{t('catalog.colRole')}</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={8} style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: '20px' }}>
                  {t('catalog.emptyFilter')}
                </td>
              </tr>
            ) : (
              filtered.map((spec) => {
              const status = getAccessStatus(spec);
              const rankText = spec.powerLevel === 'specialized' ? '—' : `#${++displayRank}`;
              const localizedUseCase = spec.useCase?.[locale] ?? spec.useCase?.['zh-tw'] ?? '';
              const localizedRole = spec.roleI18n?.[locale] ?? spec.role;

              return (
                <tr key={spec.id}>
                  <td className="rank-num">{rankText}</td>
                  <td>
                    <span className={`level-badge ${spec.powerLevel}`}>
                      {levelLabel(spec.powerLevel)}
                    </span>
                  </td>
                  <td style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
                    <div>
                      {spec.displayName}
                      {spec.deprecated && (
                        <span
                          className="chip"
                          style={{
                            marginLeft: '6px',
                            borderColor: 'rgba(245, 158, 11, 0.45)',
                            color: 'var(--status-warning)',
                          }}
                        >
                          {t('catalog.deprecated')}
                        </span>
                      )}
                    </div>
                    <div
                      className="mono"
                      style={{ fontSize: '11px', fontWeight: 400, color: 'var(--text-muted)' }}
                    >
                      {status.kind === 'live' ? status.liveLabel : spec.id}
                    </div>
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {status.kind === 'live' && (
                      <span
                        className="chip mono"
                        style={{
                          borderColor: 'rgba(16, 185, 129, 0.5)',
                          color: 'var(--status-healthy)',
                          background: 'var(--status-healthy-bg)',
                        }}
                      >
                        {t('catalog.statusUnlocked')} · {status.pct}%
                      </span>
                    )}
                    {status.kind === 'sharedPool' && (
                      <span
                        className="chip mono"
                        style={{
                          borderColor: 'rgba(56, 189, 248, 0.5)',
                          color: '#38bdf8',
                          background: 'rgba(8, 145, 178, 0.14)',
                        }}
                      >
                        {t('catalog.statusSharedPool')}
                        {status.pct !== null ? ` · ${status.pct}%` : ''}
                      </span>
                    )}
                    {status.kind === 'apiOnly' && (
                      <span className="chip">{t('catalog.statusApiOnly')}</span>
                    )}
                    {status.kind === 'locked' && (
                      <span className="chip">{t('catalog.statusLocked')}</span>
                    )}
                  </td>
                  <td style={{ whiteSpace: 'nowrap', fontWeight: 500 }}>{localizedUseCase}</td>
                  <td className="mono" style={{ whiteSpace: 'nowrap' }}>
                    {spec.capabilities.contextWindow
                      ? spec.capabilities.contextWindow >= 1_000_000
                        ? `${Math.round(spec.capabilities.contextWindow / 1_000_000)}M`
                        : `${Math.round(spec.capabilities.contextWindow / 1024)}K`
                      : '—'}
                  </td>
                  <td>
                    <div className="cap-chips">
                      {spec.capabilities.supportsThinking && (
                        <span className="chip">{t('cap.thinking')}</span>
                      )}
                      {spec.capabilities.supportsImages && (
                        <span className="chip">{t('cap.vision')}</span>
                      )}
                      {spec.capabilities.supportsVideo && (
                        <span className="chip">{t('cap.video')}</span>
                      )}
                      {spec.capabilities.supportsAudio && (
                        <span className="chip">{t('cap.audio')}</span>
                      )}
                      {spec.capabilities.supportsComputerUse && (
                        <span className="chip">{t('cap.computerUse')}</span>
                      )}
                      {spec.capabilities.supportsRealtime && (
                        <span className="chip">{t('cap.realtime')}</span>
                      )}
                    </div>
                  </td>
                  <td style={{ color: 'var(--text-secondary)', minWidth: '220px' }}>
                    {localizedRole}
                  </td>
                </tr>
              );
            })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
