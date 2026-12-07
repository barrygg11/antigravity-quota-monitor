import * as vscode from 'vscode';
import { AccountProfile, QuotaGroup, QuotaSnapshot, WakeupSchedule } from '../core/types';
import { CredentialService } from '../services/credentialService';
import { I18nService } from '../i18n';
import { maskEmail } from './statusBar';

type TreeNode =
  | { kind: 'account'; account: AccountProfile }
  | { kind: 'group'; group: QuotaGroup }
  | { kind: 'wakeup'; activeCount: number; nextRunIso: string | null }
  | { kind: 'info'; label: string; description?: string; icon: string; commandId?: string };

export class AccountTreeProvider implements vscode.TreeDataProvider<TreeNode> {
  private readonly onDidChangeTreeDataEmitter = new vscode.EventEmitter<TreeNode | undefined>();
  readonly onDidChangeTreeData = this.onDidChangeTreeDataEmitter.event;

  private snapshot: QuotaSnapshot | null = null;
  private privacyMasked = false;

  constructor(
    private readonly credentials: CredentialService,
    private readonly i18n: I18nService,
    private readonly getSchedules?: () => WakeupSchedule[],
  ) {}

  refresh(snapshot: QuotaSnapshot | null, privacyMasked: boolean): void {
    this.snapshot = snapshot;
    this.privacyMasked = privacyMasked;
    this.onDidChangeTreeDataEmitter.fire(undefined);
  }

  getTreeItem(element: TreeNode): vscode.TreeItem {
    if (element.kind === 'account') {
      const label = this.privacyMasked
        ? maskEmail(element.account.email)
        : element.account.email;
      const item = new vscode.TreeItem(label, vscode.TreeItemCollapsibleState.None);
      const descParts = [
        element.account.tier,
        element.account.isActive ? this.i18n.t('tree.active') : element.account.label,
      ].filter(Boolean);
      item.description = descParts.join(' · ');
      item.iconPath = new vscode.ThemeIcon(element.account.isActive ? 'account' : 'person');
      item.contextValue = 'account';
      item.command = {
        command: 'agMonitor.switchAccount',
        title: 'Switch Account',
        arguments: [element.account.email],
      };
      return item;
    }

    if (element.kind === 'group') {
      const item = new vscode.TreeItem(
        this.i18n.localizePoolName(element.group.groupName),
        vscode.TreeItemCollapsibleState.None,
      );
      const parts: string[] = [`${element.group.remainingPercentage}%`];
      const liveMs = element.group.resetTimeIso
        ? Math.max(0, Date.parse(element.group.resetTimeIso) - Date.now())
        : 0;
      if (element.group.resetTimeIso && liveMs > 0) {
        parts.push(this.i18n.formatResetClock(element.group.resetTimeIso));
      } else if (element.group.remainingPercentage >= 100) {
        parts.push(this.i18n.t('status.fullStandby'));
      }
      if (element.group.weeklyWindow) {
        parts.push(
          this.i18n.t('tree.weeklyShort', {
            pct: element.group.weeklyWindow.remainingPercentage,
          }),
        );
      }
      item.description = parts.join(' · ');
      const iconName =
        element.group.healthLevel === 'healthy'
          ? 'pass-filled'
          : element.group.healthLevel === 'warning'
            ? 'warning'
            : 'error';
      item.iconPath = new vscode.ThemeIcon(iconName);
      item.command = {
        command: 'agMonitor.openDashboard',
        title: 'Open Dashboard',
      };
      return item;
    }

    if (element.kind === 'wakeup') {
      const item = new vscode.TreeItem(
        this.i18n.t('tree.wakeupLabel', { count: element.activeCount }),
        vscode.TreeItemCollapsibleState.None,
      );
      if (element.nextRunIso) {
        item.description = this.i18n.t('tree.wakeupNext', {
          time: this.i18n.formatResetClock(element.nextRunIso),
        });
      }
      item.iconPath = new vscode.ThemeIcon('zap');
      item.command = {
        command: 'agMonitor.openDashboard',
        title: 'Open Dashboard',
      };
      return item;
    }

    const info = new vscode.TreeItem(element.label, vscode.TreeItemCollapsibleState.None);
    info.description = element.description;
    info.iconPath = new vscode.ThemeIcon(element.icon);
    if (element.commandId) {
      info.command = {
        command: element.commandId,
        title: element.label,
      };
    }
    return info;
  }

  getChildren(): TreeNode[] {
    const nodes: TreeNode[] = [];
    const accounts = this.credentials.getAccounts();

    if (accounts.length > 0) {
      for (const account of accounts) {
        nodes.push({ kind: 'account', account });
      }
    } else if (this.snapshot?.accountEmail) {
      nodes.push({
        kind: 'info',
        label: this.privacyMasked
          ? maskEmail(this.snapshot.accountEmail)
          : this.snapshot.accountEmail,
        description: this.i18n.t('tree.localSession'),
        icon: 'account',
      });
    } else {
      nodes.push({
        kind: 'info',
        label: this.i18n.t('tree.noAccounts'),
        description: this.i18n.t('tree.signInHint'),
        icon: 'plug',
        commandId: 'agMonitor.signInGoogle',
      });
    }

    if (this.snapshot?.isConnected) {
      for (const group of this.snapshot.groups) {
        nodes.push({ kind: 'group', group });
      }
    }

    const activeSchedules = (this.getSchedules?.() ?? []).filter((s) => s.enabled);
    if (activeSchedules.length > 0) {
      const nextIsos = activeSchedules
        .map((s) => s.nextRunIso)
        .filter((v): v is string => Boolean(v))
        .sort((a, b) => Date.parse(a) - Date.parse(b));
      nodes.push({
        kind: 'wakeup',
        activeCount: activeSchedules.length,
        nextRunIso: nextIsos[0] ?? null,
      });
    }

    return nodes;
  }
}
