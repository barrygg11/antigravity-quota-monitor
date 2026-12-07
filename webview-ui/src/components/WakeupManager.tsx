import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type {
  AccountProfile,
  ModelQuotaInfo,
  QuotaGroup,
  WakeupHistoryEntry,
  WakeupSchedule,
  WakeupScheduleMode,
  WakeupTimeSlot,
} from '../../../src/core/types';
import type { WebviewLocale } from '../i18n';
import type { ScheduleSaveResult } from '../vscodeApi';
import {
  ClockIcon,
  EditIcon,
  PlayIcon,
  PlusIcon,
  TrashIcon,
  XIcon,
  ZapIcon,
} from './Icons';

interface WakeupManagerProps {
  schedules: WakeupSchedule[];
  wakeupHistory: WakeupHistoryEntry[];
  accounts: AccountProfile[];
  activeModels: ModelQuotaInfo[];
  groups: QuotaGroup[];
  privacyMasked: boolean;
  locale: WebviewLocale;
  t: (key: string, params?: Record<string, string | number>) => string;
  scheduleSaveResult: ScheduleSaveResult | null;
  onSaveSchedule: (schedule: WakeupSchedule, requestId?: string) => void;
  onDeleteSchedule: (id: string) => void;
  onTriggerSchedule: (id?: string) => void;
  onClearHistory: () => void;
}

const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0]; // Mon -> Sun display order
const HOURS_24 = Array.from({ length: 24 }, (_, i) => i);
const MINUTE_PRESETS = [0, 15, 30, 45];
const WEEKDAYS = [1, 2, 3, 4, 5];
const WEEKENDS = [0, 6];
const DEFAULT_SLOTS: WakeupTimeSlot[] = [{ hour: 7, minute: 30 }, { hour: 12, minute: 30 }];
const DAY_PRESETS = [
  { label: 'wakeup.presetWeekdays', days: WEEKDAYS },
  { label: 'wakeup.presetDaily', days: WEEKDAY_ORDER },
  { label: 'wakeup.presetWeekend', days: WEEKENDS },
];

function getDayPreset(days: number[]) {
  const uniqueDays = new Set(days);
  return DAY_PRESETS.find((preset) => (
    preset.days.length === uniqueDays.size && preset.days.every((day) => uniqueDays.has(day))
  ));
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatSlot(slot: WakeupTimeSlot): string {
  return `${pad2(slot.hour)}:${pad2(slot.minute)}`;
}

function sortAndDedupeSlots(slots: WakeupTimeSlot[]): WakeupTimeSlot[] {
  const seen = new Set<string>();
  const clean: WakeupTimeSlot[] = [];
  for (const s of slots) {
    const h = Math.max(0, Math.min(23, Math.floor(s.hour)));
    const m = Math.max(0, Math.min(59, Math.floor(s.minute)));
    const key = `${h}:${m}`;
    if (!seen.has(key)) {
      seen.add(key);
      clean.push({ hour: h, minute: m });
    }
  }
  return clean.sort((a, b) => a.hour * 60 + a.minute - (b.hour * 60 + b.minute));
}

function compileVisualSlotsPreview(daysOfWeek: number[], slots: WakeupTimeSlot[]): string[] {
  const validDays = Array.from(
    new Set(daysOfWeek.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)),
  ).sort((a, b) => a - b);
  const dayExpr = validDays.length === 0 || validDays.length === 7 ? '*' : validDays.join(',');

  const byMinute = new Map<number, Set<number>>();
  for (const s of slots) {
    const set = byMinute.get(s.minute) ?? new Set<number>();
    set.add(s.hour);
    byMinute.set(s.minute, set);
  }

  const crons: string[] = [];
  for (const minute of Array.from(byMinute.keys()).sort((a, b) => a - b)) {
    const hours = Array.from(byMinute.get(minute)!).sort((a, b) => a - b);
    crons.push(`${minute} ${hours.join(',')} * * ${dayExpr}`);
  }
  return crons;
}

function maskEmail(email: string, enabled: boolean): string {
  if (!enabled) {
    return email;
  }
  const [local, domain] = email.split('@');
  return domain ? `${local.slice(0, 2)}***@${domain}` : '***';
}

function localizePoolName(group: QuotaGroup, t: (key: string) => string): string {
  const id = group.groupId.toLowerCase();
  const name = group.groupName.toLowerCase();
  if (id.includes('argon') || name.includes('argon')) {
    return t('pool.argon');
  }
  if (id.includes('3p') || id.includes('claude') || name.includes('claude') || name.includes('gpt')) {
    return t('pool.thirdParty');
  }
  if (id.includes('gemini') || name.includes('gemini')) {
    return t('pool.gemini');
  }
  return group.groupName;
}

function scoreModelForCheapWakeup(model: ModelQuotaInfo): number {
  const hay = `${model.apiModelKey ?? ''} ${model.modelId} ${model.label}`.toLowerCase();
  // Avoid image/audio/realtime specialized endpoints for text wake-up pings
  if (hay.includes('image') || hay.includes('live') || hay.includes('translate') || hay.includes('tts')) {
    return 1000;
  }
  if (hay.includes('flash-lite') || hay.includes('flash lite')) {
    return 10;
  }
  if (hay.includes('flash')) {
    return 20;
  }
  if (hay.includes('sonnet') && hay.includes('low')) {
    return 25;
  }
  if (hay.includes('sonnet')) {
    return 30;
  }
  if (hay.includes('hydrogen')) {
    return 35;
  }
  if (hay.includes('low')) {
    return 40;
  }
  if (hay.includes('opus')) {
    return 60;
  }
  return 50;
}

function pickCheapestModelsPerPool(groups: QuotaGroup[], activeModels: ModelQuotaInfo[]): string[] {
  const picked: string[] = [];
  const seen = new Set<string>();

  for (const group of groups) {
    if (!group.models || group.models.length === 0) {
      continue;
    }
    const sorted = [...group.models].sort(
      (a, b) => scoreModelForCheapWakeup(a) - scoreModelForCheapWakeup(b),
    );
    const best = sorted[0];
    const key = best?.apiModelKey ?? best?.modelId;
    if (key && !seen.has(key)) {
      seen.add(key);
      picked.push(key);
    }
  }

  if (picked.length === 0 && activeModels.length > 0) {
    const sorted = [...activeModels].sort(
      (a, b) => scoreModelForCheapWakeup(a) - scoreModelForCheapWakeup(b),
    );
    const key = sorted[0]?.apiModelKey ?? sorted[0]?.modelId;
    if (key) {
      picked.push(key);
    }
  }
  return picked;
}

function formatDateTimeShort(
  iso: string | null | undefined,
  locale: WebviewLocale,
  t: (key: string) => string,
): string {
  if (!iso) {
    return '—';
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return '—';
  }
  const now = new Date();
  const timeStr = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const isToday =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (isToday) {
    return `${t('card.today')} ${timeStr}`;
  }
  const tomorrow = new Date(now.getTime() + 86_400_000);
  const isTomorrow =
    d.getFullYear() === tomorrow.getFullYear() &&
    d.getMonth() === tomorrow.getMonth() &&
    d.getDate() === tomorrow.getDate();
  if (isTomorrow) {
    return `${t('card.tomorrow')} ${timeStr}`;
  }
  if (locale === 'en') {
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${monthNames[d.getMonth()]} ${d.getDate()} ${timeStr}`;
  }
  return `${d.getMonth() + 1}/${d.getDate()} ${timeStr}`;
}

export function WakeupManager({
  schedules,
  wakeupHistory,
  accounts,
  activeModels,
  groups,
  privacyMasked,
  locale,
  t,
  scheduleSaveResult,
  onSaveSchedule,
  onDeleteSchedule,
  onTriggerSchedule,
  onClearHistory,
}: WakeupManagerProps) {
  const [showEditor, setShowEditor] = useState(false);
  const [deleteScheduleId, setDeleteScheduleId] = useState<string | null>(null);
  const [pendingSave, setPendingSave] = useState<string | null>(null);
  const editorHeadingRef = useRef<HTMLHeadingElement>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const deleteButtonRef = useRef<HTMLButtonElement | null>(null);
  const restoreFocusRef = useRef(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState(t('wakeup.defaultScheduleName'));
  const hasCustomNameRef = useRef(false);
  const [accountEmail, setAccountEmail] = useState<string>('');
  const [mode, setMode] = useState<WakeupScheduleMode>('visual');

  // Visual drag-select state
  const [daysOfWeek, setDaysOfWeek] = useState<number[]>(WEEKDAYS);
  const [showCustomDays, setShowCustomDays] = useState(false);
  const [activeMinute, setActiveMinute] = useState<number>(30);
  const [timeSlots, setTimeSlots] = useState<WakeupTimeSlot[]>(DEFAULT_SLOTS);
  const [customTimeInput, setCustomTimeInput] = useState<string>('08:00');

  // Multi-cron state
  const [cronInputs, setCronInputs] = useState<string[]>(['30 7,12 * * 1,2,3,4,5']);
  const hasCronDraftRef = useRef(false);

  // Live authorized model selection
  const [selectedModels, setSelectedModels] = useState<string[]>([]);
  const [manualModelInput, setManualModelInput] = useState<string>('');
  const hasAutoPickedRef = useRef(false);

  // Smart safety guards
  const [onlyWhenFull, setOnlyWhenFull] = useState<boolean>(true);
  const [minWeeklyGuardPercent, setMinWeeklyGuardPercent] = useState<number>(20);
  const [promptText, setPromptText] = useState<string>('hi');

  // Validation & history UI state
  const [formError, setFormError] = useState<string | null>(null);

  // Pointer drag ref
  const dragActionRef = useRef<'add' | 'remove' | null>(null);

  useEffect(() => {
    if (!editingId && !hasCustomNameRef.current) {
      setName(t('wakeup.defaultScheduleName'));
    }
  }, [locale, editingId]);

  useEffect(() => {
    if (showEditor) {
      editorHeadingRef.current?.focus();
    } else if (restoreFocusRef.current) {
      restoreFocusRef.current = false;
      addButtonRef.current?.focus();
    }
  }, [showEditor]);

  useEffect(() => {
    if (!pendingSave || scheduleSaveResult?.requestId !== pendingSave) {
      return;
    }
    setPendingSave(null);
    if (scheduleSaveResult.error) {
      setFormError(scheduleSaveResult.error);
    } else {
      restoreFocusRef.current = true;
      setShowEditor(false);
    }
  }, [pendingSave, scheduleSaveResult]);

  useEffect(() => {
    const endDrag = () => {
      dragActionRef.current = null;
    };
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
    return () => {
      window.removeEventListener('pointerup', endDrag);
      window.removeEventListener('pointercancel', endDrag);
    };
  }, []);

  // Auto-pick 1 lightest authorized model per pool once live snapshot arrives
  useEffect(() => {
    if (!hasAutoPickedRef.current && !editingId && selectedModels.length === 0 && activeModels.length > 0) {
      const recommended = pickCheapestModelsPerPool(groups, activeModels);
      if (recommended.length > 0) {
        hasAutoPickedRef.current = true;
        setSelectedModels(recommended);
      }
    }
  }, [activeModels, groups, editingId, selectedModels.length]);

  const modelLookup = useMemo(() => {
    const map = new Map<string, ModelQuotaInfo>();
    for (const m of activeModels) {
      if (m.apiModelKey) {
        map.set(m.apiModelKey.toLowerCase(), m);
      }
      map.set(m.modelId.toLowerCase(), m);
    }
    return map;
  }, [activeModels]);

  const groupedDropdownOptions = useMemo(() => {
    const result: Array<{ groupLabel: string; models: ModelQuotaInfo[] }> = [];
    const includedKeys = new Set<string>();

    for (const g of groups) {
      const seenInGroup = new Set<string>();
      const list: ModelQuotaInfo[] = [];
      for (const m of g.models) {
        const key = (m.apiModelKey ?? m.modelId).toLowerCase();
        if (!seenInGroup.has(key)) {
          seenInGroup.add(key);
          includedKeys.add(key);
          list.push(m);
        }
      }
      if (list.length > 0) {
        result.push({
          groupLabel: `${localizePoolName(g, t)} (${g.remainingPercentage}%)`,
          models: list,
        });
      }
    }

    const leftovers = activeModels.filter(
      (m) => !includedKeys.has((m.apiModelKey ?? m.modelId).toLowerCase()),
    );
    if (leftovers.length > 0) {
      result.push({
        groupLabel: t('wakeup.models'),
        models: leftovers,
      });
    }
    return result;
  }, [groups, activeModels, t]);

  const compiledVisualCrons = useMemo(
    () => compileVisualSlotsPreview(daysOfWeek, timeSlots),
    [daysOfWeek, timeSlots],
  );

  const applyHourAction = (hour: number, action: 'add' | 'remove') => {
    setTimeSlots((prev) => {
      if (action === 'add') {
        return sortAndDedupeSlots([...prev, { hour, minute: activeMinute }]);
      }
      return prev.filter((s) => !(s.hour === hour && s.minute === activeMinute));
    });
  };

  const handleHourPointerDown = (hour: number, e: PointerEvent) => {
    e.preventDefault();
    const exists = timeSlots.some((s) => s.hour === hour && s.minute === activeMinute);
    const action: 'add' | 'remove' = exists ? 'remove' : 'add';
    dragActionRef.current = action;
    applyHourAction(hour, action);
  };

  const handleHourPointerEnter = (hour: number) => {
    if (dragActionRef.current) {
      applyHourAction(hour, dragActionRef.current);
    }
  };

  const handleGridPointerMove = (e: PointerEvent) => {
    if (!dragActionRef.current || e.pointerType === 'mouse') {
      return;
    }
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const cell = el?.closest<HTMLElement>('[data-hour]');
    if (cell) {
      const hour = Number.parseInt(cell.dataset.hour || '', 10);
      if (Number.isInteger(hour) && hour >= 0 && hour <= 23) {
        applyHourAction(hour, dragActionRef.current);
      }
    }
  };

  const handleToggleDay = (day: number) => {
    setDaysOfWeek((prev) => {
      if (prev.includes(day)) {
        return prev.length > 1 ? prev.filter((d) => d !== day) : prev;
      }
      return [...prev, day].sort((a, b) => a - b);
    });
  };

  const handleAddCustomTime = () => {
    const match = /^(\d{1,2}):(\d{2})$/.exec(customTimeInput.trim());
    if (!match) {
      return;
    }
    const hour = Number.parseInt(match[1], 10);
    const minute = Number.parseInt(match[2], 10);
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      setTimeSlots((prev) => sortAndDedupeSlots([...prev, { hour, minute }]));
    }
  };

  const handleSwitchMode = (nextMode: WakeupScheduleMode) => {
    setFormError(null);
    if (nextMode === 'cron' && !hasCronDraftRef.current) {
      setCronInputs(compiledVisualCrons.length > 0 ? compiledVisualCrons : ['']);
      hasCronDraftRef.current = true;
    }
    setMode(nextMode);
  };

  const handleAddCronPreset = (expr: string) => {
    setCronInputs((prev) => {
      const cleaned = prev.map((c) => c.trim()).filter(Boolean);
      if (cleaned.includes(expr)) {
        return prev;
      }
      if (prev.length === 1 && !prev[0].trim()) {
        return [expr];
      }
      return [...prev, expr];
    });
  };

  const handleSelectDropdownModel = (value: string) => {
    if (!value) {
      return;
    }
    setSelectedModels((prev) => (prev.includes(value) ? prev : [...prev, value]));
    setFormError(null);
  };

  const handleAddManualModel = () => {
    const clean = manualModelInput.trim();
    if (!clean) {
      return;
    }
    setSelectedModels((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
    setManualModelInput('');
    setFormError(null);
  };

  const resetFormToDefault = () => {
    setEditingId(null);
    setDeleteScheduleId(null);
    hasCustomNameRef.current = false;
    setName(t('wakeup.defaultScheduleName'));
    setAccountEmail('');
    setMode('visual');
    setDaysOfWeek(WEEKDAYS);
    setShowCustomDays(false);
    setActiveMinute(30);
    setTimeSlots(DEFAULT_SLOTS);
    setCustomTimeInput('08:00');
    setManualModelInput('');
    setCronInputs(['30 7,12 * * 1,2,3,4,5']);
    hasCronDraftRef.current = false;
    setSelectedModels(pickCheapestModelsPerPool(groups, activeModels));
    setOnlyWhenFull(true);
    setMinWeeklyGuardPercent(20);
    setPromptText('hi');
    setFormError(null);
  };

  const handleStartEdit = (sched: WakeupSchedule) => {
    resetFormToDefault();
    setShowEditor(true);
    setEditingId(sched.id);
    setName(sched.name);
    setAccountEmail(sched.accountEmail ?? '');
    const nextMode: WakeupScheduleMode =
      sched.mode !== 'cron' && sched.timeSlots?.length ? 'visual' : 'cron';
    setMode(nextMode);
    hasCronDraftRef.current = nextMode === 'cron';
    if (nextMode === 'visual' && sched.timeSlots) {
      setDaysOfWeek(sched.daysOfWeek?.length ? sched.daysOfWeek : WEEKDAY_ORDER);
      setTimeSlots(sortAndDedupeSlots(sched.timeSlots));
      setActiveMinute(sched.timeSlots[0]?.minute ?? 0);
    }
    const existingCrons =
      sched.cronExpressions && sched.cronExpressions.length > 0
        ? sched.cronExpressions
        : sched.cronExpression
          ? [sched.cronExpression]
          : ['0 8 * * 1-5'];
    setCronInputs(existingCrons);
    setSelectedModels(sched.modelIds ?? []);
    setOnlyWhenFull(sched.onlyWhenFull ?? true);
    setMinWeeklyGuardPercent(sched.minWeeklyGuardPercent ?? 20);
    setPromptText(sched.promptText ?? 'hi');
    setFormError(null);
  };

  const handleSubmit = (e: Event) => {
    e.preventDefault();
    if (pendingSave) {
      return;
    }
    setFormError(null);

    const trimmedName = name.trim();
    if (!trimmedName) {
      setFormError(t('wakeup.nameRequired'));
      return;
    }

    const crons =
      mode === 'visual'
        ? compileVisualSlotsPreview(daysOfWeek, timeSlots)
        : cronInputs.map((c) => c.trim()).filter(Boolean);

    if (crons.length === 0) {
      setFormError(t(mode === 'cron' ? 'wakeup.noCron' : 'wakeup.noSlots'));
      return;
    }

    if (selectedModels.length === 0) {
      setFormError(t('wakeup.noModelsSelected'));
      return;
    }

    const existing = editingId ? schedules.find((s) => s.id === editingId) : undefined;
    const payload: WakeupSchedule = {
      id: editingId ?? `sched-${Date.now()}`,
      name: trimmedName,
      enabled: existing ? existing.enabled : true,
      mode,
      daysOfWeek: mode === 'visual' ? daysOfWeek : undefined,
      timeSlots: mode === 'visual' ? sortAndDedupeSlots(timeSlots) : undefined,
      cronExpressions: crons,
      cronExpression: crons[0],
      modelIds: selectedModels,
      accountEmail: accountEmail || undefined,
      onlyWhenFull,
      minWeeklyGuardPercent: Math.max(0, Math.min(100, minWeeklyGuardPercent)),
      promptText: promptText.trim() || 'hi',
      lastRunIso: existing?.lastRunIso,
      lastStatus: existing?.lastStatus,
      lastMessage: existing?.lastMessage,
    };

    const requestId = crypto.randomUUID();
    setPendingSave(requestId);
    onSaveSchedule(payload, requestId);
  };

  const resolveModelDisplay = (key: string): string => {
    const found = modelLookup.get(key.toLowerCase());
    return found ? found.label : key;
  };

  const renderStatusTag = (status?: 'success' | 'skipped' | 'error') => {
    if (!status) {
      return null;
    }
    const label =
      status === 'success'
        ? t('wakeup.statusSuccess')
        : status === 'skipped'
          ? t('wakeup.statusSkipped')
          : t('wakeup.statusError');
    return <span className={`status-tag ${status}`}>{label}</span>;
  };

  const renderGuardSummary = (full: boolean, weekly: number) => {
    const guards = [
      full ? t('wakeup.guardFullTag') : '',
      weekly > 0 ? t('wakeup.guardWeeklyTag', { n: weekly }) : '',
    ].filter(Boolean);
    return guards.length > 0 ? guards.join(' · ') : t('wakeup.guardsOff');
  };

  if (!showEditor) {
    const canTestAll = schedules.some((schedule) => schedule.enabled);
    return (
      <section className="card wakeup-panel" aria-labelledby="wakeup-overview-title">
        <div className="wakeup-section-head">
          <div className="wakeup-title-block">
            <h3 id="wakeup-overview-title" className="wakeup-title">{t('wakeup.title')}</h3>
            <p>{t('wakeup.subtitle')}</p>
          </div>
          <button
            ref={addButtonRef}
            type="button"
            className="btn btn-primary"
            onClick={() => {
              resetFormToDefault();
              setShowEditor(true);
            }}
          >
            <PlusIcon />
            {t('wakeup.add')}
          </button>
        </div>

        {schedules.length === 0 ? (
          <p className="wakeup-empty">{t('wakeup.empty')}</p>
        ) : (
          <ul className="schedule-list">
            {schedules.map((schedule) => {
              const slots = schedule.mode !== 'cron' ? schedule.timeSlots ?? [] : [];
              const days = schedule.daysOfWeek?.length ? schedule.daysOfWeek : WEEKDAY_ORDER;
              const preset = getDayPreset(days);
              const dayLabel = preset
                ? t(preset.label)
                : t('wakeup.customRepeat', {
                  days: WEEKDAY_ORDER.filter((day) => days.includes(day)).map((day) => t('wakeup.day' + day)).join(' / '),
                });
              const crons = schedule.cronExpressions?.length
                ? schedule.cronExpressions
                : [schedule.cronExpression].filter(Boolean);
              const nextRun = schedule.nextRunIso && formatDateTimeShort(schedule.nextRunIso, locale, t);
              const confirmDelete = deleteScheduleId === schedule.id;

              return (
                <li className="schedule-row" key={schedule.id}>
                  <div className="schedule-row-main">
                    <div className="schedule-identity">
                      <div className="schedule-name">
                        <strong>{schedule.name}</strong>
                        <span className="schedule-state">
                          <span className={'status-dot' + (schedule.enabled ? ' online' : '')} aria-hidden="true" />
                          {t(schedule.enabled ? 'wakeup.enabledBadge' : 'wakeup.pausedBadge')}
                        </span>
                      </div>
                      <div className="schedule-frequency">
                        <ClockIcon size={13} />
                        {slots.length > 0 ? (
                          <>
                            <span>{dayLabel}</span>
                            <span className="mono">{slots.slice(0, 2).map(formatSlot).join(' / ')}</span>
                            {slots.length > 2 && <span>{t('wakeup.moreTimes', { n: slots.length - 2 })}</span>}
                          </>
                        ) : (
                          <span>{t('wakeup.modeCron')}</span>
                        )}
                      </div>
                    </div>

                    {schedule.enabled && nextRun && (
                      <div className="schedule-next">
                        <span>{t('wakeup.nextRun')}</span>
                        <time className="mono" dateTime={schedule.nextRunIso ?? undefined}>{nextRun}</time>
                      </div>
                    )}

                    <div className="wakeup-actions schedule-actions">
                      <button type="button" className="btn" onClick={() => handleStartEdit(schedule)}>
                        <EditIcon />
                        {t('wakeup.edit')}
                      </button>
                      <button type="button" className="btn" onClick={() => onSaveSchedule({ ...schedule, enabled: !schedule.enabled })}>
                        {t(schedule.enabled ? 'wakeup.pause' : 'wakeup.enable')}
                      </button>
                      <button
                        type="button"
                        className="btn schedule-delete"
                        aria-expanded={confirmDelete}
                        onClick={(e) => {
                          deleteButtonRef.current = e.currentTarget;
                          setDeleteScheduleId(confirmDelete ? null : schedule.id);
                        }}
                      >
                        <TrashIcon />
                        {t('wakeup.delete')}
                      </button>
                    </div>
                  </div>

                  {confirmDelete && (
                    <div className="wakeup-actions schedule-delete-confirmation" role="group" aria-label={t('wakeup.deleteSchedulePrompt')}>
                      <span>{t('wakeup.deleteSchedulePrompt')}</span>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          setDeleteScheduleId(null);
                          deleteButtonRef.current?.focus();
                        }}
                      >
                        {t('wakeup.cancelEdit')}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm schedule-delete"
                        onClick={() => {
                          onDeleteSchedule(schedule.id);
                          setDeleteScheduleId(null);
                          addButtonRef.current?.focus();
                        }}
                      >
                        {t('wakeup.confirmDelete')}
                      </button>
                    </div>
                  )}

                  <details className="wakeup-disclosure schedule-details">
                    <summary>{t('wakeup.details')}</summary>
                    <div className="wakeup-disclosure-body">
                      <dl className="schedule-facts">
                        <div>
                          <dt>{t('wakeup.account')}</dt>
                          <dd>{schedule.accountEmail ? maskEmail(schedule.accountEmail, privacyMasked) : t('wakeup.accountActive')}</dd>
                        </div>
                        <div>
                          <dt>{t('wakeup.models')}</dt>
                          <dd>{schedule.modelIds.map(resolveModelDisplay).join(' / ') || '—'}</dd>
                        </div>
                        <div>
                          <dt>{t('wakeup.guardConditions')}</dt>
                          <dd>{renderGuardSummary(schedule.onlyWhenFull ?? true, schedule.minWeeklyGuardPercent ?? 20)}</dd>
                        </div>
                        <div>
                          <dt>{t(slots.length > 0 ? 'wakeup.times' : 'wakeup.modeCron')}</dt>
                          <dd className="mono">{slots.length > 0 ? slots.map(formatSlot).join(' / ') : crons.join('  /  ')}</dd>
                        </div>
                        {schedule.lastRunIso && (
                          <div>
                            <dt>{t('wakeup.lastRun')}</dt>
                            <dd>
                              {formatDateTimeShort(schedule.lastRunIso, locale, t)} {renderStatusTag(schedule.lastStatus)}
                              {schedule.lastMessage && <div>{schedule.lastMessage}</div>}
                            </dd>
                          </div>
                        )}
                      </dl>
                      <div className="wakeup-actions">
                        <button type="button" className="btn btn-sm" onClick={() => onTriggerSchedule(schedule.id)}>
                          <PlayIcon />
                          {t('wakeup.run')}
                        </button>
                      </div>
                      <p className="wakeup-hint">{t('wakeup.testNote')}</p>
                    </div>
                  </details>
                </li>
              );
            })}
          </ul>
        )}

        <details className="wakeup-disclosure wakeup-history">
          <summary>{t(canTestAll ? 'wakeup.historyAndTest' : 'wakeup.historyToggle', { n: wakeupHistory.length })}</summary>
          <div className="wakeup-disclosure-body">
            {wakeupHistory.length === 0 ? (
              <p className="wakeup-hint">{t('wakeup.historyEmpty')}</p>
            ) : (
              <>
                <ul className="history-list">
                  {wakeupHistory.map((item) => (
                    <li className="history-item" key={item.id}>
                      <div className="history-entry-title">
                        {renderStatusTag(item.status)}
                        <strong>{item.scheduleName}</strong>
                        <time className="mono" dateTime={item.timestampIso}>{formatDateTimeShort(item.timestampIso, locale, t)}</time>
                        <span className="mono">{item.durationMs} ms</span>
                      </div>
                      <span className="history-message">{item.message}</span>
                    </li>
                  ))}
                </ul>
                <button type="button" className="btn btn-sm" onClick={onClearHistory}>
                  {t('wakeup.clearHistory')}
                </button>
              </>
            )}
            {canTestAll && (
              <div className="wakeup-actions">
                <button type="button" className="btn btn-sm" onClick={() => onTriggerSchedule()}>
                  <PlayIcon />
                  {t('wakeup.runAll')}
                </button>
                <span className="wakeup-hint">{t('wakeup.testNote')}</span>
              </div>
            )}
          </div>
        </details>
      </section>
    );
  }

  const dayPreset = showCustomDays ? undefined : getDayPreset(daysOfWeek);
  return (
    <section className="card wakeup-panel" aria-labelledby="wakeup-editor-title">
      <h3 id="wakeup-editor-title" className="wakeup-title" tabIndex={-1} ref={editorHeadingRef}>
        {editingId ? t('wakeup.editorEditTitle') : t('wakeup.editorCreateTitle')}
      </h3>
      <form onSubmit={handleSubmit} className="wakeup-editor" aria-busy={Boolean(pendingSave)}>
        <fieldset className="wakeup-fields" disabled={Boolean(pendingSave)}>
          {/* Name + Account Row */}
          <div className="form-grid">
            <div className="field">
              <label htmlFor="sched-name">{t('wakeup.name')}</label>
              <input
                id="sched-name"
                className="input"
                placeholder={t('wakeup.namePlaceholder')}
                value={name}
                onInput={(e) => {
                  hasCustomNameRef.current = true;
                  setName((e.target as HTMLInputElement).value);
                }}
                required
              />
            </div>

            <div className="field">
              <label htmlFor="sched-account">{t('wakeup.account')}</label>
              <select
                id="sched-account"
                className="select"
                value={accountEmail}
                onChange={(e) => setAccountEmail((e.target as HTMLSelectElement).value)}
              >
                <option value="">{t('wakeup.accountActive')}</option>
                {accounts.map((acc) => (
                  <option key={acc.email} value={acc.email}>
                    {maskEmail(acc.email, privacyMasked)}
                    {acc.tier ? ` (${acc.tier})` : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <section className="wakeup-form-section" aria-labelledby="wakeup-times-title">
            <div className="wakeup-section-head">
              <h4 id="wakeup-times-title">{t('wakeup.times')}</h4>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => handleSwitchMode(mode === 'visual' ? 'cron' : 'visual')}
              >
                {t(mode === 'visual' ? 'wakeup.useCron' : 'wakeup.useVisual')}
              </button>
            </div>
            {mode === 'visual' && (
              <>
                <div className="day-toolbar">
                  <label htmlFor="sched-days">{t('wakeup.weekdays')}</label>
                  <select
                    id="sched-days"
                    className="select"
                    value={dayPreset?.label ?? 'custom'}
                    onChange={(e) => {
                      const preset = DAY_PRESETS.find(({ label }) => label === e.currentTarget.value);
                      setShowCustomDays(!preset);
                      if (preset) setDaysOfWeek(preset.days);
                    }}
                  >
                    {DAY_PRESETS.map(({ label }) => <option key={label} value={label}>{t(label)}</option>)}
                    <option value="custom">{t('wakeup.customDays')}</option>
                  </select>
                  {!dayPreset && (
                    <div className="day-pills" role="group" aria-label={t('wakeup.customDays')}>
                      {WEEKDAY_ORDER.map((day) => (
                        <button
                          type="button"
                          key={day}
                          className={'day-pill' + (daysOfWeek.includes(day) ? ' active' : '')}
                          aria-pressed={daysOfWeek.includes(day)}
                          onClick={() => handleToggleDay(day)}
                        >
                          {t('wakeup.day' + day)}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="slot-chips">
                  {timeSlots.length === 0 ? (
                    <span style={{ fontSize: '11px', color: 'var(--status-warning)' }}>
                      {t('wakeup.noSlots')}
                    </span>
                  ) : (
                    timeSlots.map((slot) => {
                      const key = formatSlot(slot);
                      return (
                        <span className="chip-removable accent mono" key={key}>
                          <span>{key}</span>
                          <button
                            type="button"
                            className="chip-remove-btn"
                            aria-label={t('wakeup.removeItem', { item: key })}
                            onClick={() =>
                              setTimeSlots((prev) =>
                                prev.filter((s) => !(s.hour === slot.hour && s.minute === slot.minute)),
                              )
                            }
                          >
                            <XIcon />
                          </button>
                        </span>
                      );
                    })
                  )}
                </div>

                <div className="custom-time-row">
                  <input
                    type="time"
                    className="input mono"
                    aria-label={t('wakeup.timeInput')}
                    value={customTimeInput}
                    onInput={(e) => setCustomTimeInput(e.currentTarget.value)}
                  />
                  <button type="button" className="btn" onClick={handleAddCustomTime} disabled={!customTimeInput}>
                    <PlusIcon />
                    {t('wakeup.addCustomTime')}
                  </button>
                </div>
                <details className="wakeup-disclosure">
                  <summary>{t('wakeup.batchTimes')}</summary>
                  <div className="wakeup-disclosure-body">
                    <div className="minute-toolbar">
                      <div>
                        <div style={{ fontSize: '12px', fontWeight: 500 }}>{t('wakeup.dragTitle')}</div>
                        <div className="card-subtitle">{t('wakeup.dragHint')}</div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
                          {t('wakeup.minuteLabel')}:
                        </span>
                        {MINUTE_PRESETS.map((m) => (
                          <button
                            type="button"
                            key={m}
                            className={`day-pill mono ${activeMinute === m ? 'active' : ''}`}
                            style={{ minWidth: '38px', height: '24px', fontSize: '11px' }}
                            onClick={() => setActiveMinute(m)}
                          >
                            :{pad2(m)}
                          </button>
                        ))}
                        <input
                          type="number"
                          className="input mono"
                          min={0}
                          max={59}
                          aria-label={t('wakeup.customMinute')}
                          value={activeMinute}
                          onInput={(e) => {
                            const v = Number.parseInt((e.target as HTMLInputElement).value, 10);
                            if (Number.isFinite(v)) {
                              setActiveMinute(Math.max(0, Math.min(59, v)));
                            }
                          }}
                          style={{ width: '56px', padding: '3px 6px', fontSize: '11px' }}
                        />
                      </div>
                    </div>

                    <div
                      className="hour-grid"
                      role="group"
                      aria-label={t('wakeup.dragTitle')}
                      onPointerMove={handleGridPointerMove}
                    >
                      {HOURS_24.map((hour) => {
                        const isSelectedAtMinute = timeSlots.some(
                          (s) => s.hour === hour && s.minute === activeMinute,
                        );
                        const otherSlotsInHour = timeSlots.filter(
                          (s) => s.hour === hour && s.minute !== activeMinute,
                        );
                        const hasOther = otherSlotsInHour.length > 0;
                        const subText = isSelectedAtMinute
                          ? `:${pad2(activeMinute)}`
                          : hasOther
                            ? `:${pad2(otherSlotsInHour[0].minute)}${otherSlotsInHour.length > 1 ? '+' : ''}`
                            : '';

                        return (
                          <button
                            type="button"
                            key={hour}
                            data-hour={hour}
                            className={`hour-cell ${isSelectedAtMinute ? 'selected' : ''} ${hasOther ? 'has-other-minute' : ''}`}
                            aria-pressed={isSelectedAtMinute}
                            onPointerDown={(e) => handleHourPointerDown(hour, e)}
                            onPointerEnter={() => handleHourPointerEnter(hour)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                applyHourAction(hour, isSelectedAtMinute ? 'remove' : 'add');
                              }
                            }}
                          >
                            <span>{pad2(hour)}</span>
                            {subText && <span className="hour-cell-sub">{subText}</span>}
                          </button>
                        );
                      })}
                    </div>

                    <div className="wakeup-actions">
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          setActiveMinute(30);
                          setTimeSlots(DEFAULT_SLOTS);
                        }}
                      >
                        {t('wakeup.presetWorkShift')}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          setActiveMinute(0);
                          setTimeSlots([
                            { hour: 8, minute: 0 },
                            { hour: 13, minute: 0 },
                            { hour: 18, minute: 0 },
                          ]);
                        }}
                      >
                        {t('wakeup.presetFiveHour')}
                      </button>
                      {timeSlots.length > 0 && (
                        <button type="button" className="btn btn-sm" onClick={() => setTimeSlots([])}>
                          {t('wakeup.clearTimes')}
                        </button>
                      )}
                    </div>

                    {compiledVisualCrons.length > 0 && (
                      <div className="cron-preview">
                        <span>{t('wakeup.compiledCrons')}:</span>
                        {compiledVisualCrons.map((c) => (
                          <span className="chip mono" key={c}>
                            {c}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </details>
              </>
            )}
            {mode === 'cron' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <div className="wakeup-section-head">
                  <span style={{ fontSize: '12px', fontWeight: 500 }}>{t('wakeup.cronListTitle')}</span>
                  <div className="pill-group">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => handleAddCronPreset('30 7 * * 1-5')}
                    >
                      {t('wakeup.cronPresetWork')}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => handleAddCronPreset('0 */5 * * *')}
                    >
                      {t('wakeup.cronPreset5h')}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => handleAddCronPreset('0 8 * * *')}
                    >
                      {t('wakeup.cronPresetDaily8')}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => handleAddCronPreset('0 8 * * 1')}
                    >
                      {t('wakeup.cronPresetMon8')}
                    </button>
                  </div>
                </div>

                <div className="cron-list">
                  {cronInputs.map((expr, idx) => (
                    <div className="cron-row" key={idx}>
                      <input
                        className="input mono"
                        placeholder="30 7 * * 1-5"
                        aria-label={t('wakeup.cronRule', { n: idx + 1 })}
                        value={expr}
                        onInput={(e) => {
                          const val = (e.target as HTMLInputElement).value;
                          setCronInputs((prev) => prev.map((item, i) => (i === idx ? val : item)));
                        }}
                      />
                      {cronInputs.length > 1 && (
                        <button
                          type="button"
                          className="btn btn-icon"
                          aria-label={t('wakeup.removeItem', { item: t('wakeup.cronRule', { n: idx + 1 }) })}
                          onClick={() => setCronInputs((prev) => prev.filter((_, i) => i !== idx))}
                        >
                          <TrashIcon size={13} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                <div>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setCronInputs((prev) => [...prev, '0 13 * * 1-5'])}
                  >
                    <PlusIcon size={12} />
                    <span>{t('wakeup.addCronRow')}</span>
                  </button>
                </div>
              </div>
            )}
          </section>

          <section className="wakeup-form-section" aria-labelledby="wakeup-models-title">
            <div className="wakeup-section-head">
              <h4 id="wakeup-models-title">{t('wakeup.models')}</h4>
              {activeModels.length > 0 && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    const picked = pickCheapestModelsPerPool(groups, activeModels);
                    if (picked.length > 0) {
                      setSelectedModels(picked);
                      setFormError(null);
                    }
                  }}
                >
                  <ZapIcon size={12} />
                  {t('wakeup.pickCheapestPerPool')}
                </button>
              )}
            </div>

            {groupedDropdownOptions.length > 0 ? (
              <div className="model-picker-row">
                <select
                  className="select"
                  aria-label={t('wakeup.modelPickerTitle')}
                  value=""
                  onChange={(e) => {
                    const el = e.target as HTMLSelectElement;
                    handleSelectDropdownModel(el.value);
                    el.value = '';
                  }}
                >
                  <option value="">{t('wakeup.modelSelectPlaceholder')}</option>
                  {groupedDropdownOptions.map((grp) => (
                    <optgroup label={grp.groupLabel} key={grp.groupLabel}>
                      {grp.models.map((m) => {
                        const key = m.apiModelKey ?? m.modelId;
                        const already = selectedModels.includes(key);
                        return (
                          <option key={key} value={key} disabled={already}>
                            {already ? '✓ ' : ''}
                            {m.label} ({m.remainingPercentage}%) — {key}
                          </option>
                        );
                      })}
                    </optgroup>
                  ))}
                </select>
              </div>
            ) : (
              <div className="model-picker-row">
                <input
                  className="input mono"
                  aria-label={t('wakeup.modelId')}
                  placeholder={t('wakeup.modelId')}
                  value={manualModelInput}
                  onInput={(e) => setManualModelInput((e.target as HTMLInputElement).value)}
                />
                <button type="button" className="btn btn-sm" onClick={handleAddManualModel}>
                  {t('wakeup.manualModelAdd')}
                </button>
              </div>
            )}

            {/* Selected model chips */}
            <div className="slot-chips">
              {selectedModels.length === 0 ? (
                <span style={{ fontSize: '11px', color: 'var(--status-warning)' }}>
                  {t('wakeup.noModelsSelected')}
                </span>
              ) : (
                selectedModels.map((key) => (
                  <span className="chip-removable" key={key}>
                    <span>{resolveModelDisplay(key)}</span>
                    <button
                      type="button"
                      className="chip-remove-btn"
                      aria-label={t('wakeup.removeItem', { item: resolveModelDisplay(key) })}
                      onClick={() => setSelectedModels((prev) => prev.filter((m) => m !== key))}
                    >
                      <XIcon />
                    </button>
                  </span>
                ))
              )}
            </div>

            {groupedDropdownOptions.length === 0 && <p className="wakeup-hint">{t('wakeup.modelOfflineHint')}</p>}
          </section>

          <details className="wakeup-disclosure wakeup-guards">
            <summary>
              {t('wakeup.guardsTitle')}
              <span className="wakeup-disclosure-hint">{renderGuardSummary(onlyWhenFull, minWeeklyGuardPercent)}</span>
            </summary>
            <div className="guard-grid wakeup-disclosure-body">
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={onlyWhenFull}
                  onChange={(e) => setOnlyWhenFull((e.target as HTMLInputElement).checked)}
                />
                <span>
                  <strong>{t('wakeup.onlyWhenFull')}</strong>
                  <span className="card-subtitle wakeup-guard-description">{t('wakeup.onlyWhenFullDesc')}</span>
                </span>
              </label>

              <div className="field">
                <label htmlFor="sched-weekly-guard">{t('wakeup.minWeeklyGuard')}</label>
                <input
                  id="sched-weekly-guard"
                  type="number"
                  className="input mono"
                  min={0}
                  max={100}
                  value={minWeeklyGuardPercent}
                  onInput={(e) => {
                    const v = Number.parseInt((e.target as HTMLInputElement).value, 10);
                    setMinWeeklyGuardPercent(Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : 0);
                  }}
                />
                <span className="card-subtitle">{t('wakeup.minWeeklyGuardDesc')}</span>
              </div>

              <div className="field">
                <label htmlFor="sched-prompt">{t('wakeup.promptLabel')}</label>
                <input
                  id="sched-prompt"
                  className="input mono"
                  maxLength={40}
                  value={promptText}
                  onInput={(e) => setPromptText((e.target as HTMLInputElement).value)}
                />
              </div>
            </div>
          </details>
        </fieldset>

        {formError && <p className="wakeup-error" role="alert">{formError}</p>}

        <div className="wakeup-actions wakeup-editor-footer">
          <button
            type="button"
            className="btn"
            disabled={Boolean(pendingSave)}
            onClick={() => {
              restoreFocusRef.current = true;
              setShowEditor(false);
            }}
          >
            {t('wakeup.cancelEdit')}
          </button>
          <button type="submit" className="btn btn-primary" disabled={Boolean(pendingSave)}>
            {t(pendingSave ? 'wakeup.saving' : editingId ? 'wakeup.saveEdit' : 'wakeup.saveNew')}
          </button>
        </div>
      </form>
    </section>
  );
}
