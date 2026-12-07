import * as vscode from 'vscode';
import { AppContainer } from './container';

let app: AppContainer | null = null;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  app = new AppContainer(context);
  context.subscriptions.push(app);

  const treeView = vscode.window.createTreeView('agMonitor.accountsView', {
    treeDataProvider: app.accountTree,
    showCollapseAll: false,
  });
  context.subscriptions.push(treeView);

  context.subscriptions.push(
    vscode.commands.registerCommand('agMonitor.openDashboard', () => {
      app?.openDashboard();
    }),
    vscode.commands.registerCommand('agMonitor.openQuickPick', () => {
      app?.quickPick.show(app.quotaManager.getLastSnapshot());
    }),
    vscode.commands.registerCommand('agMonitor.refresh', async () => {
      await app?.refreshQuota(true);
    }),
    vscode.commands.registerCommand('agMonitor.syncGeminiCatalog', async () => {
      await app?.syncGeminiCatalog();
    }),
    vscode.commands.registerCommand('agMonitor.togglePrivacyMask', async () => {
      if (!app) {
        return;
      }
      const current = app.config.getConfig().privacyMasked;
      await app.config.updateConfig('privacyMasked', !current);
    }),
    vscode.commands.registerCommand(
      'agMonitor.switchAccount',
      async (emailOrNode?: string | { account?: { email: string } }) => {
        if (!app) {
          return;
        }
        let target =
          typeof emailOrNode === 'string' ? emailOrNode : emailOrNode?.account?.email;
        if (!target) {
          const accounts = app.credentials.getAccounts();
          if (accounts.length === 0) {
            void vscode.window.showInformationMessage(app.i18n.t('quickpick.noAccounts'));
            return;
          }
          const picked = await vscode.window.showQuickPick(
            accounts.map((a) => ({
              label: a.email,
              description: [a.tier, a.isActive ? app!.i18n.t('tree.active') : a.label]
                .filter(Boolean)
                .join(' · '),
            })),
            { placeHolder: app.i18n.t('quickpick.selectAccount') },
          );
          target = picked?.label;
        }
        if (target) {
          await app.credentials.setActiveAccount(target);
          void vscode.window.showInformationMessage(
            app.i18n.t('account.switched', { email: target }),
          );
          await app.refreshQuota(true);
        }
      },
    ),
    vscode.commands.registerCommand('agMonitor.addAccount', async () => {
      await app?.signInWithGoogle();
    }),
    vscode.commands.registerCommand('agMonitor.signInGoogle', async () => {
      await app?.signInWithGoogle();
    }),
    vscode.commands.registerCommand('agMonitor.importGoogleOAuthClient', async () => {
      await app?.configureGoogleOAuthClient('import');
    }),
    vscode.commands.registerCommand('agMonitor.removeGoogleOAuthClient', async () => {
      await app?.configureGoogleOAuthClient('remove');
    }),
    vscode.commands.registerCommand(
      'agMonitor.removeAccount',
      async (node?: { account?: { email: string } }) => {
        if (!app) {
          return;
        }
        let email = node?.account?.email;
        if (!email) {
          const accounts = app.credentials.getAccounts();
          if (accounts.length === 0) {
            void vscode.window.showInformationMessage(app.i18n.t('quickpick.noAccounts'));
            return;
          }
          const picked = await vscode.window.showQuickPick(
            accounts.map((a) => ({
              label: a.email,
              description: [a.tier, a.isActive ? app!.i18n.t('tree.active') : a.label]
                .filter(Boolean)
                .join(' · '),
            })),
            { placeHolder: app.i18n.t('quickpick.selectRemoveAccount') },
          );
          email = picked?.label;
        }
        if (!email) {
          return;
        }
        await app.credentials.removeAccount(email);
        void vscode.window.showInformationMessage(app.i18n.t('account.removed', { email }));
        await app.refreshQuota(true);
      },
    ),
    vscode.commands.registerCommand('agMonitor.triggerWakeupNow', async () => {
      await app?.triggerWakeupWithFeedback();
    }),
    vscode.commands.registerCommand('agMonitor.showLogs', () => {
      app?.logger.show();
    }),
  );

  void app.start();
}

export function deactivate(): void {
  app?.dispose();
  app = null;
}
