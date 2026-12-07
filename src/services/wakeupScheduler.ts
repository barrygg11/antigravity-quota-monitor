import * as vscode from 'vscode';
import { CronExpressionParser } from 'cron-parser';
import {
  WakeupHistoryEntry,
  WakeupSchedule,
  WakeupTimeSlot,
} from '../core/types';
import { LogService } from './logService';

const SCHEDULES_KEY = 'agMonitor.wakeupSchedules';
const HISTORY_KEY = 'agMonitor.wakeupHistory';
const MAX_HISTORY_ENTRIES = 30;

export interface WakeupExecutionResult {
  status: 'success' | 'skipped' | 'error';
  message: string;
}

/**
 * Compiles visual weekday selection + multiple HH:MM time slots into minimal 5-field cron expressions.
 * Groups slots sharing the same minute into compact `m h1,h2,h3 * * d1,d2` rules.
 */
export function compileVisualSlotsToCrons(
  daysOfWeek: number[],
  timeSlots: WakeupTimeSlot[],
): string[] {
  const validDays = Array.from(
    new Set(daysOfWeek.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)),
  ).sort((a, b) => a - b);

  const dayExpr =
    validDays.length === 0 || validDays.length === 7 ? '*' : validDays.join(',');

  const byMinute = new Map<number, Set<number>>();
  for (const slot of timeSlots) {
    if (
      !Number.isInteger(slot.hour) ||
      slot.hour < 0 ||
      slot.hour > 23 ||
      !Number.isInteger(slot.minute) ||
      slot.minute < 0 ||
      slot.minute > 59
    ) {
      continue;
    }
    const hours = byMinute.get(slot.minute) ?? new Set<number>();
    hours.add(slot.hour);
    byMinute.set(slot.minute, hours);
  }

  const crons: string[] = [];
  for (const minute of Array.from(byMinute.keys()).sort((a, b) => a - b)) {
    const hours = Array.from(byMinute.get(minute)!).sort((a, b) => a - b);
    crons.push(`${minute} ${hours.join(',')} * * ${dayExpr}`);
  }
  return crons;
}

export function getScheduleCrons(schedule: WakeupSchedule): string[] {
  if (schedule.mode === 'visual' && schedule.timeSlots && schedule.timeSlots.length > 0) {
    const compiled = compileVisualSlotsToCrons(
      schedule.daysOfWeek ?? [0, 1, 2, 3, 4, 5, 6],
      schedule.timeSlots,
    );
    if (compiled.length > 0) {
      return compiled;
    }
  }
  const list = (schedule.cronExpressions ?? [])
    .map((c) => c.trim())
    .filter(Boolean);
  if (list.length > 0) {
    return list;
  }
  return schedule.cronExpression?.trim() ? [schedule.cronExpression.trim()] : [];
}

export function computeEarliestNextRun(
  cronExpressions: string[],
  now: Date = new Date(),
): string | null {
  let earliestMs: number | null = null;
  for (const exprText of cronExpressions) {
    try {
      const expr = CronExpressionParser.parse(exprText, { currentDate: now });
      const nextMs = expr.next().toDate().getTime();
      if (earliestMs === null || nextMs < earliestMs) {
        earliestMs = nextMs;
      }
    } catch {
      // ignore invalid expression
    }
  }
  return earliestMs !== null ? new Date(earliestMs).toISOString() : null;
}

export class WakeupScheduler implements vscode.Disposable {
  private timer: NodeJS.Timeout | null = null;
  private readonly onDidChangeEmitter = new vscode.EventEmitter<WakeupSchedule[]>();
  readonly onDidChange = this.onDidChangeEmitter.event;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly logger: LogService,
    private readonly onTriggerCallback: (
      schedule: WakeupSchedule,
      manual: boolean,
    ) => Promise<WakeupExecutionResult>,
    private readonly t?: (key: string, params?: Record<string, string | number>) => string,
  ) {}

  getSchedules(): WakeupSchedule[] {
    const raw = this.context.globalState.get<WakeupSchedule[]>(SCHEDULES_KEY, []);
    const now = new Date();
    return raw.map((s) => {
      const crons = getScheduleCrons(s);
      return {
        ...s,
        mode: s.mode ?? (s.timeSlots && s.timeSlots.length > 0 ? 'visual' : 'cron'),
        cronExpressions: crons,
        cronExpression: crons[0] ?? s.cronExpression ?? '',
        nextRunIso: s.enabled ? computeEarliestNextRun(crons, now) : null,
      };
    });
  }

  getHistory(): WakeupHistoryEntry[] {
    return this.context.globalState.get<WakeupHistoryEntry[]>(HISTORY_KEY, []);
  }

  async clearHistory(): Promise<void> {
    await this.context.globalState.update(HISTORY_KEY, []);
    this.onDidChangeEmitter.fire(this.getSchedules());
  }

  async saveSchedule(schedule: WakeupSchedule): Promise<WakeupSchedule[]> {
    const crons = getScheduleCrons(schedule);
    if (crons.length === 0) {
      throw new Error(
        this.t?.('wakeup.emptyCron') ?? '請至少選擇一個時間或填寫一條有效的 Cron 表達式。',
      );
    }
    // Validate EVERY cron expression before persisting
    for (const c of crons) {
      try {
        CronExpressionParser.parse(c);
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        throw new Error(
          this.t?.('wakeup.invalidCron', { expr: c, err: errMsg }) ??
            `無效的 Cron 表達式「${c}」：${errMsg}`,
        );
      }
    }

    const normalized: WakeupSchedule = {
      ...schedule,
      cronExpressions: crons,
      cronExpression: crons[0],
      modelIds: Array.from(new Set(schedule.modelIds.map((m) => m.trim()).filter(Boolean))),
      onlyWhenFull: schedule.onlyWhenFull ?? true,
      minWeeklyGuardPercent: schedule.minWeeklyGuardPercent ?? 20,
      promptText: schedule.promptText?.trim() || 'hi',
    };

    const existing = this.context.globalState.get<WakeupSchedule[]>(SCHEDULES_KEY, []);
    const idx = existing.findIndex((s) => s.id === normalized.id);
    const next =
      idx >= 0
        ? existing.map((s, i) => (i === idx ? normalized : s))
        : [...existing, normalized];

    await this.context.globalState.update(SCHEDULES_KEY, next);
    const hydrated = this.getSchedules();
    this.onDidChangeEmitter.fire(hydrated);
    return hydrated;
  }

  async deleteSchedule(id: string): Promise<WakeupSchedule[]> {
    const existing = this.context.globalState.get<WakeupSchedule[]>(SCHEDULES_KEY, []);
    const next = existing.filter((s) => s.id !== id);
    await this.context.globalState.update(SCHEDULES_KEY, next);
    const hydrated = this.getSchedules();
    this.onDidChangeEmitter.fire(hydrated);
    return hydrated;
  }

  start(): void {
    this.stop();
    this.timer = setInterval(() => {
      void this.tick();
    }, 30_000);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async triggerNow(scheduleId?: string): Promise<WakeupHistoryEntry[]> {
    const schedules = this.getSchedules();
    const targets = scheduleId
      ? schedules.filter((s) => s.id === scheduleId)
      : schedules.filter((s) => s.enabled);

    const results: WakeupHistoryEntry[] = [];
    for (const schedule of targets) {
      const entry = await this.executeSchedule(schedule, true);
      results.push(entry);
    }
    return results;
  }

  private async tick(): Promise<void> {
    const now = new Date();
    const schedules = this.getSchedules().filter((s) => s.enabled);

    for (const schedule of schedules) {
      const crons = getScheduleCrons(schedule);
      const lastRunMs = schedule.lastRunIso ? Date.parse(schedule.lastRunIso) : 0;
      if (now.getTime() - lastRunMs <= 55_000) {
        continue;
      }

      let isDue = false;
      for (const exprText of crons) {
        try {
          const expr = CronExpressionParser.parse(exprText, {
            currentDate: new Date(now.getTime() - 30_000),
          });
          const nextRun = expr.next().toDate();
          if (nextRun.getTime() <= now.getTime()) {
            isDue = true;
            break;
          }
        } catch (err) {
          this.logger.warn(`Invalid cron "${exprText}" in "${schedule.name}": ${String(err)}`);
        }
      }

      if (isDue) {
        await this.executeSchedule(schedule, false);
      }
    }
  }

  private async executeSchedule(
    schedule: WakeupSchedule,
    manual: boolean,
  ): Promise<WakeupHistoryEntry> {
    const started = Date.now();
    this.logger.info(
      `[Wakeup] Executing "${schedule.name}" (manual=${manual}, models=${schedule.modelIds.join(', ')})`,
    );

    let result: WakeupExecutionResult;
    try {
      result = await this.onTriggerCallback(schedule, manual);
    } catch (err) {
      result = {
        status: 'error',
        message: err instanceof Error ? err.message : String(err),
      };
    }

    const finishedIso = new Date().toISOString();
    const durationMs = Date.now() - started;

    const existing = this.context.globalState.get<WakeupSchedule[]>(SCHEDULES_KEY, []);
    const nextSchedules = existing.map((s) =>
      s.id === schedule.id
        ? {
            ...s,
            lastRunIso: finishedIso,
            lastStatus: result.status,
            lastMessage: result.message,
          }
        : s,
    );
    await this.context.globalState.update(SCHEDULES_KEY, nextSchedules);

    const historyEntry: WakeupHistoryEntry = {
      id: `hist-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestampIso: finishedIso,
      scheduleId: schedule.id,
      scheduleName: schedule.name,
      accountEmail: schedule.accountEmail,
      models: schedule.modelIds,
      status: result.status,
      durationMs,
      message: result.message,
    };

    const nextHistory = [historyEntry, ...this.getHistory()].slice(0, MAX_HISTORY_ENTRIES);
    await this.context.globalState.update(HISTORY_KEY, nextHistory);
    this.onDidChangeEmitter.fire(this.getSchedules());
    return historyEntry;
  }

  dispose(): void {
    this.stop();
    this.onDidChangeEmitter.dispose();
  }
}
