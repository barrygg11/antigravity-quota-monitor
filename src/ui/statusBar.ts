import * as vscode from 'vscode';
import {
  MonitorConfig,
  QuotaGroup,
  QuotaHealthLevel,
  QuotaSnapshot,
  QuotaWindow,
  UserModelPreferences,
} from '../core/types';
import { I18nService } from '../i18n';

function healthCodicon(level: QuotaHealthLevel): string {
  switch (level) {
    case 'healthy':
      return '$(pass-filled)';
    case 'warning':
      return '$(warning)';
    case 'critical':
    case 'exhausted':
      return '$(error)';
    default:
      return '$(pulse)';
  }
}

function shortPoolName(groupName: string): string {
  const lower = groupName.trim().toLowerCase();
  if (lower.includes('claude') || lower.includes('gpt') || lower.includes('3p')) {
    return 'Claude';
  }
  if (lower.includes('argon')) {
    return 'Argon';
  }
  if (lower.includes('gemini')) {
    return groupName
      .replace(/^Gemini\s+Models$/i, 'Gemini')
      .replace(/^Gemini\s+/i, 'G')
      .slice(0, 12);
  }
  return groupName.slice(0, 12);
}

export class StatusBarController implements vscode.Disposable {
  private readonly item: vscode.StatusBarItem;

  constructor(private readonly i18n: I18nService) {
    this.item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
    this.item.name = 'Antigravity Quota Monitor';
    this.item.command = 'agMonitor.openDashboard';
    this.setConnecting();
    this.item.show();
  }

  setConnecting(): void {
    this.item.text = `$(sync~spin) ${this.i18n.t('status.connecting')}`;
    this.item.backgroundColor = undefined;
    this.item.tooltip = this.i18n.t('app.title');
  }

  update(
    snapshot: QuotaSnapshot,
    config: MonitorConfig,
    preferences: UserModelPreferences,
  ): void {
    this.item.command =
      config.displayMode === 'quickpick' ? 'agMonitor.openQuickPick' : 'agMonitor.openDashboard';

    if (!snapshot.isConnected) {
      this.item.text = `$(debug-disconnect) ${this.i18n.t('status.offline')}`;
      this.item.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
      this.item.tooltip = snapshot.errorMessage || this.i18n.t('status.offlineHint');
      return;
    }

    const primary = selectPrimaryGroup(snapshot.groups, preferences.pinnedGroups);
    if (!primary) {
      this.item.text = '$(pulse) AG';
      this.item.backgroundColor = undefined;
      this.item.tooltip = this.buildTooltip(snapshot, config);
      return;
    }

    this.item.text = formatStatusBarMultiPool(
      snapshot.groups,
      preferences.pinnedGroups,
      config.statusBarFormat,
    );
    this.item.tooltip = this.buildTooltip(snapshot, config);

    if (primary.healthLevel === 'exhausted' || primary.healthLevel === 'critical') {
      this.item.backgroundColor = new vscode.ThemeColor('statusBarItem.errorBackground');
    } else if (primary.healthLevel === 'warning') {
      this.item.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
    } else {
      this.item.backgroundColor = undefined;
    }
  }

  private appendQuotaReading(md: vscode.MarkdownString, pct: number): void {
    if (!Number.isFinite(pct)) {
      md.appendText(this.i18n.t('status.quotaUnavailable'));
      return;
    }

    const remaining = Math.max(0, Math.min(100, pct));
    const halfSegments = remaining === 0 || remaining === 100
      ? remaining / 5
      : Math.max(1, Math.min(19, Math.round(remaining / 5)));
    const filled = Math.floor(halfSegments / 2);
    const half = halfSegments % 2;
    const meter = '■'.repeat(filled) + (half ? '◧' : '') + '□'.repeat(10 - filled - half);

    md.appendMarkdown('`' + meter + '` &nbsp; **');
    md.appendText(this.i18n.t('status.remainingQuota', { pct: remaining }));
    md.appendMarkdown('**');
  }

  private appendWindowLine(md: vscode.MarkdownString, win: QuotaWindow, now: Date): void {
    const label = win.windowKind === 'fiveHour'
      ? this.i18n.t('status.col5h')
      : win.windowKind === 'weekly'
        ? this.i18n.t('status.colWeekly')
        : this.i18n.localizeWindowName(win.windowKind, win.windowName);

    this.appendQuotaReading(md, win.remainingPercentage);
    md.appendMarkdown(' · ');
    md.appendText(label);

    if (win.resetTimeValid && win.resetTimeIso && Date.parse(win.resetTimeIso) > now.getTime()) {
      md.appendMarkdown(' · ');
      md.appendText(this.i18n.t(win.windowKind === 'fiveHour' ? 'status.refillsAt' : 'status.resetsAt', {
        clock: this.i18n.formatResetClock(win.resetTimeIso, now),
      }));
    } else if (win.remainingPercentage >= 100) {
      md.appendMarkdown(' · ');
      md.appendText(this.i18n.t('status.fullCompact'));
    }

    md.appendMarkdown('  \n');
  }

  private buildTooltip(snapshot: QuotaSnapshot, config: MonitorConfig): vscode.MarkdownString {
    const md = new vscode.MarkdownString('', true);
    const now = new Date();
    const email = snapshot.accountEmail
      ? config.privacyMasked
        ? maskEmail(snapshot.accountEmail)
        : snapshot.accountEmail
      : snapshot.source === 'local'
        ? this.i18n.t('status.localServer')
        : this.i18n.t('status.authorized');

    md.appendMarkdown('### $(pulse) ');
    md.appendText(this.i18n.t('status.quotaOverview'));
    if (snapshot.plan) {
      md.appendMarkdown(' · ');
      md.appendText(snapshot.plan.tierLabel);
    }
    md.appendMarkdown('\n');
    md.appendText(email);

    const sep = this.i18n.colon();
    if (config.showCredits && snapshot.availableAICredits !== undefined) {
      md.appendMarkdown(
        ' · $(sparkle) ' + this.i18n.t('status.aiCredits') + sep + '**' + snapshot.availableAICredits.toLocaleString() + '**',
      );
    }
    if (config.showCredits && snapshot.promptCredits) {
      md.appendMarkdown(
        ' · $(credit-card) ' + this.i18n.t('status.promptCredits') + sep +
        '**' + snapshot.promptCredits.available.toLocaleString() + '**/' + snapshot.promptCredits.monthly.toLocaleString(),
      );
    }
    md.appendMarkdown('\n\n---\n\n');

    for (const group of snapshot.groups) {
      const fiveHour = group.fiveHourWindow ?? group.quotaWindows.find((win) => win.windowKind === 'fiveHour');
      const weekly = group.weeklyWindow ?? group.quotaWindows.find((win) => win.windowKind === 'weekly');
      const shown = new Set<string>();

      md.appendMarkdown(healthCodicon(group.healthLevel) + ' **');
      md.appendText(this.i18n.localizePoolName(group.groupName));
      md.appendMarkdown('**');
      if (group.weeklyLocked) {
        md.appendMarkdown(' · $(lock) ');
        md.appendText(this.i18n.t('status.weeklyLocked'));
      }
      md.appendMarkdown('  \n');

      for (const win of [fiveHour, weekly, ...group.quotaWindows]) {
        if (win && !shown.has(win.windowId)) {
          this.appendWindowLine(md, win, now);
          shown.add(win.windowId);
        }
      }

      if (shown.size === 0) {
        this.appendQuotaReading(md, group.remainingPercentage);
        md.appendMarkdown('  \n');
      }
      if (!weekly && snapshot.plan?.hasWeeklyCap) {
        md.appendText(this.i18n.t('status.colWeekly') + ' · ' + this.i18n.t('status.weeklyUnreported'));
      }
      md.appendMarkdown('\n\n');
    }

    if (snapshot.groups.length > 0) {
      md.appendMarkdown('---\n\n');
    }

    const hint = config.displayMode === 'quickpick' ? 'status.clickQuickPick' : 'status.clickHint';
    md.appendMarkdown('$(dashboard) *' + this.i18n.t(hint) + '*');
    return md;
  }

  dispose(): void {
    this.item.dispose();
  }
}

export function selectPrimaryGroup(
  groups: QuotaGroup[],
  pinnedGroupIds: string[],
): QuotaGroup | undefined {
  if (groups.length === 0) {
    return undefined;
  }
  if (pinnedGroupIds.length > 0) {
    const pinnedSet = new Set(pinnedGroupIds);
    const pinned = groups.filter((g) => pinnedSet.has(g.groupId));
    if (pinned.length > 0) {
      return pinned.reduce((low, g) =>
        g.remainingPercentage < low.remainingPercentage ? g : low,
      );
    }
  }
  return groups.reduce((low, g) => (g.remainingPercentage < low.remainingPercentage ? g : low));
}

export function formatStatusBarText(
  group: QuotaGroup,
  format: MonitorConfig['statusBarFormat'],
): string {
  const icon = healthCodicon(group.healthLevel);
  const name = shortPoolName(group.groupName);
  const effectivePct = `${group.remainingPercentage}%`;
  const resetSuffix =
    group.timeUntilResetFormatted &&
    group.timeUntilResetFormatted !== '—' &&
    group.timeUntilResetFormatted !== 'Ready'
      ? ` (${group.timeUntilResetFormatted.replace(/\s+/g, '')})`
      : '';

  switch (format) {
    case 'icon':
      return '$(pulse)';
    case 'dot':
      return icon;
    case 'percent':
      return effectivePct;
    case 'compact':
      return `${icon} ${effectivePct}`;
    case 'namePercent':
      return `${name} ${effectivePct}${resetSuffix}`;
    case 'standard':
    default:
      return `${icon} ${name} ${effectivePct}${resetSuffix}`;
  }
}

/**
 * Displays up to 2 key pools side-by-side in standard/namePercent modes for instant glanceability
 * (e.g., "$(pass-filled) Gemini 47% (3h30m) · Claude 100%").
 */
export function formatStatusBarMultiPool(
  groups: QuotaGroup[],
  pinnedGroupIds: string[],
  format: MonitorConfig['statusBarFormat'],
): string {
  const primary = selectPrimaryGroup(groups, pinnedGroupIds);
  if (!primary) {
    return '$(pulse) AG';
  }
  if (format !== 'standard' && format !== 'namePercent') {
    return formatStatusBarText(primary, format);
  }

  const ordered =
    pinnedGroupIds.length > 0
      ? groups.filter((g) => pinnedGroupIds.includes(g.groupId))
      : [...groups].sort((a, b) => a.remainingPercentage - b.remainingPercentage);

  const displayList = (ordered.length > 0 ? ordered : [primary]).slice(0, 2);

  return displayList
    .map((g, idx) => {
      const icon = idx === 0 || g.healthLevel !== 'healthy' ? `${healthCodicon(g.healthLevel)} ` : '';
      const name = shortPoolName(g.groupName);
      const resetSuffix =
        g.remainingPercentage < 100 &&
        g.timeUntilResetFormatted &&
        g.timeUntilResetFormatted !== '—' &&
        g.timeUntilResetFormatted !== 'Ready'
          ? ` (${g.timeUntilResetFormatted.replace(/\s+/g, '')})`
          : '';
      return format === 'standard'
        ? `${icon}${name} ${g.remainingPercentage}%${resetSuffix}`
        : `${name} ${g.remainingPercentage}%${resetSuffix}`;
    })
    .join('  ·  ');
}

export function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!domain) {
    return '***';
  }
  const visible = local.slice(0, 2);
  return `${visible}***@${domain}`;
}
