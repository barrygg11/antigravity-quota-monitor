import * as vscode from 'vscode';
import { QuotaSnapshot } from '../core/types';
import { I18nService } from '../i18n';

interface QuotaQuickPickItem extends vscode.QuickPickItem {
  action?: 'dashboard' | 'refresh' | 'syncCatalog' | 'triggerWakeup';
}

export class QuickPickController {
  constructor(
    private readonly i18n: I18nService,
    private readonly onRefresh: () => Promise<QuotaSnapshot>,
    private readonly onOpenDashboard: () => void,
    private readonly onSyncCatalog: () => Promise<void>,
    private readonly onTriggerWakeup?: () => Promise<void>,
  ) {}

  show(snapshot: QuotaSnapshot | null): void {
    const qp = vscode.window.createQuickPick<QuotaQuickPickItem>();
    qp.title = this.i18n.t('quickpick.title');
    qp.placeholder = this.i18n.t('quickpick.placeholder');
    qp.matchOnDescription = true;
    qp.matchOnDetail = true;

    const refreshBtn: vscode.QuickInputButton = {
      iconPath: new vscode.ThemeIcon('sync'),
      tooltip: this.i18n.t('quickpick.refresh'),
    };
    const dashboardBtn: vscode.QuickInputButton = {
      iconPath: new vscode.ThemeIcon('pulse'),
      tooltip: this.i18n.t('quickpick.openDashboard'),
    };
    qp.buttons = [refreshBtn, dashboardBtn];

    const render = (snap: QuotaSnapshot | null) => {
      const items: QuotaQuickPickItem[] = [];
      const sep = this.i18n.colon();

      if (!snap || !snap.isConnected) {
        items.push({
          label: `$(debug-disconnect) ${this.i18n.t('status.offline')}`,
          description: snap?.errorMessage || this.i18n.t('quickpick.offlineDesc'),
        });
      } else {
        for (const group of snap.groups) {
          const poolLabel = this.i18n.localizePoolName(group.groupName);
          items.push({
            label: poolLabel,
            kind: vscode.QuickPickItemKind.Separator,
          });
          const windowSummary = group.quotaWindows
            .map((w) => {
              const winLabel = this.i18n.localizeWindowName(w.windowKind, w.windowName);
              const liveMs = w.resetTimeIso
                ? Math.max(0, Date.parse(w.resetTimeIso) - Date.now())
                : 0;
              const timing =
                w.resetTimeValid && w.resetTimeIso && liveMs > 0
                  ? `${this.i18n.formatResetClock(w.resetTimeIso)} (${this.i18n.formatDuration(liveMs)})`
                  : w.remainingPercentage >= 100
                    ? this.i18n.t('status.fullStandby')
                    : this.i18n.t('status.ready');
              return `${winLabel}${sep}${w.remainingPercentage}% · ${timing}`;
            })
            .join('  |  ');

          const primaryMs = group.resetTimeIso
            ? Math.max(0, Date.parse(group.resetTimeIso) - Date.now())
            : 0;
          const desc =
            group.resetTimeIso && primaryMs > 0
              ? this.i18n.t('quickpick.remaining', {
                  pct: group.remainingPercentage,
                  reset: this.i18n.formatDuration(primaryMs),
                })
              : this.i18n.t('quickpick.remainingStandby', { pct: group.remainingPercentage });

          items.push({
            label: `$(dashboard) ${poolLabel}`,
            description: desc,
            detail: windowSummary || undefined,
          });
          for (const model of group.models) {
            const ctx = model.capabilities.contextWindow
              ? model.capabilities.contextWindow >= 1_000_000
                ? `${Math.round(model.capabilities.contextWindow / 1_000_000)}M ${this.i18n.t('quickpick.ctxSuffix')}`
                : `${Math.round(model.capabilities.contextWindow / 1024)}K ${this.i18n.t('quickpick.ctxSuffix')}`
              : '';
            items.push({
              label: `    $(sparkle) ${model.label}`,
              description: `${model.remainingPercentage}%`,
              detail: [
                model.apiModelKey ?? model.modelId,
                ctx,
                model.capabilities.supportsThinking ? this.i18n.t('quickpick.thinking') : '',
              ]
                .filter(Boolean)
                .join(' · '),
            });
          }
        }
      }

      items.push({
        label: this.i18n.t('quickpick.actions'),
        kind: vscode.QuickPickItemKind.Separator,
      });
      items.push({
        label: `$(pulse) ${this.i18n.t('quickpick.openDashboard')}`,
        action: 'dashboard',
      });
      items.push({
        label: `$(sync) ${this.i18n.t('quickpick.refresh')}`,
        action: 'refresh',
      });
      if (this.onTriggerWakeup) {
        items.push({
          label: `$(zap) ${this.i18n.t('quickpick.triggerWakeup')}`,
          action: 'triggerWakeup',
        });
      }
      items.push({
        label: `$(cloud-download) ${this.i18n.t('quickpick.syncCatalog')}`,
        action: 'syncCatalog',
      });

      qp.items = items;
    };

    render(snapshot);

    qp.onDidTriggerButton(async (btn) => {
      if (btn === refreshBtn) {
        qp.busy = true;
        const fresh = await this.onRefresh();
        qp.busy = false;
        render(fresh);
      } else if (btn === dashboardBtn) {
        qp.hide();
        this.onOpenDashboard();
      }
    });

    qp.onDidAccept(async () => {
      const selected = qp.selectedItems[0];
      if (!selected?.action) {
        return;
      }
      if (selected.action === 'dashboard') {
        qp.hide();
        this.onOpenDashboard();
      } else if (selected.action === 'refresh') {
        qp.busy = true;
        const fresh = await this.onRefresh();
        qp.busy = false;
        render(fresh);
      } else if (selected.action === 'triggerWakeup') {
        qp.hide();
        await this.onTriggerWakeup?.();
      } else if (selected.action === 'syncCatalog') {
        qp.hide();
        await this.onSyncCatalog();
      }
    });

    qp.onDidHide(() => qp.dispose());
    qp.show();
  }
}
