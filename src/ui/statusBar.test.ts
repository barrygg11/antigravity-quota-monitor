import { describe, expect, it, vi } from 'vitest';

const { statusItem } = vi.hoisted(() => ({
  statusItem: { tooltip: undefined as { value: string } | undefined, show() {}, dispose() {} },
}));

vi.mock('vscode', () => ({
  window: { createStatusBarItem: () => statusItem },
  StatusBarAlignment: { Right: 2 },
  ThemeColor: class {},
  MarkdownString: class {
    value = '';
    appendText(text: string) { this.value += text; }
    appendMarkdown(markdown: string) { this.value += markdown; }
  },
}));

import { formatStatusBarMultiPool, formatStatusBarText, maskEmail, selectPrimaryGroup, StatusBarController } from './statusBar';
import { DEFAULT_MONITOR_CONFIG, QuotaGroup, QuotaWindow } from '../core/types';
import { I18nService } from '../i18n';

function makeGroup(id: string, name: string, pct: number): QuotaGroup {
  return {
    groupId: id,
    groupName: name,
    family: 'gemini-4',
    models: [],
    quotaWindows: [],
    bottleneck: 'single',
    weeklyLocked: false,
    remainingPercentage: pct,
    resetTimeIso: null,
    resetTimeDisplay: '15:00',
    timeUntilResetFormatted: '3h',
    isExhausted: pct <= 0,
    healthLevel: pct <= 0 ? 'exhausted' : pct <= 10 ? 'critical' : pct <= 30 ? 'warning' : 'healthy',
  };
}

function makeWindow(kind: QuotaWindow['windowKind'], pct: number, resetTimeIso: string | null = null): QuotaWindow {
  return {
    windowId: kind,
    windowName: kind,
    windowKind: kind,
    remainingPercentage: pct,
    isExhausted: pct === 0,
    resetTimeIso,
    timeUntilResetMs: 0,
    timeUntilResetFormatted: '',
    resetTimeDisplay: '',
    resetTimeValid: resetTimeIso !== null,
    source: 'official',
  };
}

function tooltipFor(groups: QuotaGroup[], hasWeeklyCap = true): string {
  const bar = new StatusBarController(new I18nService());
  bar.update({
    timestampIso: new Date().toISOString(),
    source: 'authorized',
    isConnected: true,
    plan: { tierKind: 'pro', tierLabel: 'Google AI Pro', hasFiveHourRefresh: true, hasWeeklyCap },
    accountEmail: 'user@example.test',
    models: [],
    allModels: [],
    groups,
  }, { ...DEFAULT_MONITOR_CONFIG, privacyMasked: true }, {
    pinnedGroups: [], pinnedModels: [], visibleModels: [], groupOrder: [], customGroupNames: {},
  });
  bar.dispose();
  return statusItem.tooltip?.value ?? '';
}

describe('StatusBar formatting helpers', () => {
  it('selects pinned group over lowest unpinned group', () => {
    const g1 = makeGroup('g1', 'Gemini 4 Frontier', 80);
    const g2 = makeGroup('g2', 'Gemini 3.8 Flash', 15);
    expect(selectPrimaryGroup([g1, g2], ['g1'])?.groupId).toBe('g1');
    expect(selectPrimaryGroup([g1, g2], [])?.groupId).toBe('g2');
  });

  it('formats all 6 status bar modes with Codicons (no emojis)', () => {
    const g = makeGroup('g1', 'Gemini 4 Neon', 72);
    expect(formatStatusBarText(g, 'icon')).toBe('$(pulse)');
    expect(formatStatusBarText(g, 'dot')).toBe('$(pass-filled)');
    expect(formatStatusBarText(g, 'percent')).toBe('72%');
    expect(formatStatusBarText(g, 'compact')).toBe('$(pass-filled) 72%');
    expect(formatStatusBarText(g, 'namePercent')).toBe('G4 Neon 72% (3h)');
    expect(formatStatusBarText(g, 'standard')).toBe('$(pass-filled) G4 Neon 72% (3h)');
  });

  it('formats multi-pool status bar concisely with countdown on active pool', () => {
    const gemini = makeGroup('gemini', 'Gemini Models', 47);
    const claude = makeGroup('claude', 'Claude and GPT models', 100);
    expect(formatStatusBarMultiPool([claude, gemini], [], 'standard')).toBe(
      '$(pass-filled) Gemini 47% (3h)  ·  Claude 100%',
    );
  });

  it('masks email addresses safely', () => {
    expect(maskEmail('developer@example.com')).toBe('de***@example.com');
  });
});

describe('StatusBar quota tooltip', () => {
  it('shows one segmented meter per window, exact percentages and a short refill time', () => {
    const reset = new Date(Date.now() + 2 * 60 * 60 * 1000);
    const fiveHour = makeWindow('fiveHour', 15, reset.toISOString());
    const weekly = makeWindow('weekly', 77);
    const tooltip = tooltipFor([{
      ...makeGroup('gemini', 'Gemini Models', 15),
      quotaWindows: [{ ...fiveHour }, weekly],
      fiveHourWindow: fiveHour,
    }]);

    expect(tooltip.match(/`[■◧□]{10}`/g)).toEqual(['`■◧□□□□□□□□`', '`■■■■■■■◧□□`']);
    expect(tooltip).toContain('剩 15%');
    expect(tooltip).toContain('剩 77%');
    expect(tooltip).toContain(`${new I18nService().formatResetClock(reset.toISOString())} 補充`);
    expect(tooltip).toContain('us***@example.test');
    expect(tooltip).not.toContain('user@example.test');
  });

  it('distinguishes full and exhausted windows from an unreported weekly limit', () => {
    const full = makeWindow('fiveHour', 100);
    const exhausted = makeWindow('weekly', 0);
    const tooltip = tooltipFor([
      { ...makeGroup('gemini', 'Gemini Models', 100), quotaWindows: [full] },
      { ...makeGroup('claude', 'Claude Models', 0), quotaWindows: [exhausted], weeklyLocked: true },
    ]);

    expect(tooltip.match(/`[■◧□]{10}`/g)).toEqual(['`■■■■■■■■■■`', '`□□□□□□□□□□`']);
    expect(tooltip).toContain('滿額待命');
    expect(tooltip).toContain('方案未提供明細');
    expect(tooltip).toContain('已達每週上限');
  });
});
