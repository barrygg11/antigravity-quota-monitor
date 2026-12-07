import * as vscode from 'vscode';
import { MonitorConfig, QuotaHealthLevel, QuotaSnapshot } from '../core/types';
import { I18nService } from '../i18n';

export class NotificationService {
  private readonly lastNotifiedLevel = new Map<string, QuotaHealthLevel>();

  constructor(private readonly i18n: I18nService) {}

  evaluate(snapshot: QuotaSnapshot, config: MonitorConfig): void {
    if (!config.notificationEnabled || !snapshot.isConnected) {
      return;
    }

    for (const group of snapshot.groups) {
      const prev = this.lastNotifiedLevel.get(group.groupId);
      const curr = group.healthLevel;

      if (curr === 'healthy' || curr === 'unknown') {
        this.lastNotifiedLevel.delete(group.groupId);
        continue;
      }

      if (prev === curr) {
        continue;
      }

      this.lastNotifiedLevel.set(group.groupId, curr);

      const remainingMs = group.resetTimeIso
        ? Math.max(0, Date.parse(group.resetTimeIso) - Date.now())
        : 0;
      const params = {
        group: this.i18n.localizePoolName(group.groupName),
        pct: group.remainingPercentage,
        reset: group.resetTimeIso
          ? this.i18n.formatDuration(remainingMs)
          : group.timeUntilResetFormatted,
      };

      if (curr === 'exhausted') {
        void vscode.window.showErrorMessage(this.i18n.t('notify.exhausted', params));
      } else if (curr === 'critical') {
        void vscode.window.showWarningMessage(this.i18n.t('notify.critical', params));
      } else if (curr === 'warning') {
        void vscode.window.showInformationMessage(this.i18n.t('notify.warning', params));
      }
    }
  }
}
