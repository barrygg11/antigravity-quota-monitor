import { describe, expect, it, vi } from 'vitest';

vi.mock('vscode', () => ({
  EventEmitter: class {
    event = () => ({ dispose: () => {} });
    fire() {}
    dispose() {}
  },
}));

import {
  WakeupScheduler,
  compileVisualSlotsToCrons,
  computeEarliestNextRun,
  getScheduleCrons,
} from './wakeupScheduler';
import type { WakeupSchedule } from '../core/types';
import type { LogService } from './logService';

function createMockContext() {
  const store = new Map<string, unknown>();
  return {
    globalState: {
      get: <T>(key: string, defaultValue?: T): T =>
        store.has(key) ? (store.get(key) as T) : (defaultValue as T),
      update: async (key: string, value: unknown) => {
        store.set(key, value);
      },
    },
  } as unknown as import('vscode').ExtensionContext;
}

const mockLogger = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
} as unknown as LogService;

describe('compileVisualSlotsToCrons', () => {
  it('groups multiple hours sharing the same minute into one compact cron', () => {
    const crons = compileVisualSlotsToCrons(
      [1, 2, 3, 4, 5],
      [
        { hour: 12, minute: 30 },
        { hour: 7, minute: 30 },
        { hour: 17, minute: 30 },
      ],
    );
    expect(crons).toEqual(['30 7,12,17 * * 1,2,3,4,5']);
  });

  it('produces separate crons when slots have distinct minutes and wildcard for all 7 days', () => {
    const crons = compileVisualSlotsToCrons(
      [0, 1, 2, 3, 4, 5, 6],
      [
        { hour: 7, minute: 30 },
        { hour: 12, minute: 45 },
        { hour: 18, minute: 30 },
      ],
    );
    expect(crons).toEqual(['30 7,18 * * *', '45 12 * * *']);
  });

  it('ignores out-of-range slot values safely', () => {
    const crons = compileVisualSlotsToCrons(
      [1, 5, 9],
      [
        { hour: 25, minute: 0 },
        { hour: 8, minute: 65 },
        { hour: 9, minute: 15 },
      ],
    );
    expect(crons).toEqual(['15 9 * * 1,5']);
  });
});

describe('getScheduleCrons & computeEarliestNextRun', () => {
  it('resolves visual, multi-cron, and legacy single-cron schedules', () => {
    const visualSched: WakeupSchedule = {
      id: 'v1',
      name: 'Visual',
      enabled: true,
      mode: 'visual',
      daysOfWeek: [1, 3, 5],
      timeSlots: [
        { hour: 8, minute: 0 },
        { hour: 13, minute: 0 },
      ],
      cronExpression: '0 8 * * 1-5',
      modelIds: ['gemini-3.1-flash-lite'],
    };
    expect(getScheduleCrons(visualSched)).toEqual(['0 8,13 * * 1,3,5']);

    const multiCronSched: WakeupSchedule = {
      id: 'c1',
      name: 'Multi',
      enabled: true,
      mode: 'cron',
      cronExpressions: ['30 7 * * 1-5', '0 14 * * 1-5'],
      cronExpression: '30 7 * * 1-5',
      modelIds: ['claude-sonnet-5-5'],
    };
    expect(getScheduleCrons(multiCronSched)).toEqual(['30 7 * * 1-5', '0 14 * * 1-5']);

    const legacySched: WakeupSchedule = {
      id: 'l1',
      name: 'Legacy',
      enabled: true,
      cronExpression: '0 9 * * *',
      modelIds: ['gemini-4-hydrogen'],
    };
    expect(getScheduleCrons(legacySched)).toEqual(['0 9 * * *']);
  });

  it('picks the earliest upcoming fire time across multiple cron expressions', () => {
    const refNow = new Date(2026, 11, 7, 8, 0, 0); // local 08:00
    const nextIso = computeEarliestNextRun(['0 18 * * *', '30 9 * * *', 'not-a-cron'], refNow);
    expect(nextIso).not.toBeNull();
    const nextDate = new Date(nextIso!);
    expect(nextDate.getHours()).toBe(9);
    expect(nextDate.getMinutes()).toBe(30);
  });
});

describe('WakeupScheduler persistence & execution history', () => {
  it('rejects invalid cron expressions and records history on triggerNow', async () => {
    const ctx = createMockContext();
    const callback = vi.fn().mockResolvedValue({
      status: 'success',
      message: 'gemini-3.1-flash-lite: OK (420ms)',
    });
    const scheduler = new WakeupScheduler(ctx, mockLogger, callback);

    await expect(
      scheduler.saveSchedule({
        id: 'bad',
        name: 'Bad',
        enabled: true,
        mode: 'cron',
        cronExpressions: ['invalid cron expr'],
        cronExpression: 'invalid cron expr',
        modelIds: ['gemini-3.1-flash-lite'],
      }),
    ).rejects.toThrow();

    const saved = await scheduler.saveSchedule({
      id: 'good',
      name: 'Morning Dual Pool',
      enabled: true,
      mode: 'visual',
      daysOfWeek: [1, 2, 3, 4, 5],
      timeSlots: [
        { hour: 7, minute: 30 },
        { hour: 12, minute: 30 },
      ],
      cronExpression: '',
      modelIds: ['gemini-3.1-flash-lite', 'claude-sonnet-5-5'],
      onlyWhenFull: true,
      minWeeklyGuardPercent: 20,
    });

    expect(saved).toHaveLength(1);
    expect(saved[0].cronExpressions).toEqual(['30 7,12 * * 1,2,3,4,5']);
    expect(saved[0].nextRunIso).toBeTruthy();

    await scheduler.triggerNow('good');
    expect(callback).toHaveBeenCalledTimes(1);

    const history = scheduler.getHistory();
    expect(history).toHaveLength(1);
    expect(history[0].status).toBe('success');
    expect(history[0].models).toEqual(['gemini-3.1-flash-lite', 'claude-sonnet-5-5']);

    const updated = scheduler.getSchedules();
    expect(updated[0].lastStatus).toBe('success');

    await scheduler.clearHistory();
    expect(scheduler.getHistory()).toHaveLength(0);
    scheduler.dispose();
  });
});
