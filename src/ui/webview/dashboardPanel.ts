import * as vscode from 'vscode';
import * as crypto from 'crypto';
import {
  DashboardStatePayload,
  ExtensionToWebviewMessage,
  WebviewToExtensionMessage,
} from './protocol';

export class DashboardPanel implements vscode.Disposable {
  public static readonly viewType = 'agMonitor.dashboard';
  private panel: vscode.WebviewPanel | null = null;
  private readonly onMessageEmitter = new vscode.EventEmitter<WebviewToExtensionMessage>();
  readonly onMessage = this.onMessageEmitter.event;

  constructor(private readonly extensionUri: vscode.Uri) {}

  show(initialState: DashboardStatePayload): void {
    if (this.panel) {
      this.panel.reveal(vscode.ViewColumn.One);
      this.postMessage({ type: 'state', payload: initialState });
      return;
    }

    this.panel = vscode.window.createWebviewPanel(
      DashboardPanel.viewType,
      'Antigravity Quota Monitor',
      vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'webview-ui', 'dist')],
      },
    );

    this.panel.webview.html = this.buildHtml(this.panel.webview);

    this.panel.webview.onDidReceiveMessage((msg: WebviewToExtensionMessage) => {
      this.onMessageEmitter.fire(msg);
    });

    this.panel.onDidDispose(() => {
      this.panel = null;
    });

    this.postMessage({ type: 'state', payload: initialState });
  }

  postMessage(message: ExtensionToWebviewMessage): void {
    if (this.panel) {
      void this.panel.webview.postMessage(message);
    }
  }

  private buildHtml(webview: vscode.Webview): string {
    const nonce = crypto.randomBytes(16).toString('hex');
    const distUri = vscode.Uri.joinPath(this.extensionUri, 'webview-ui', 'dist');
    const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(distUri, 'assets', 'index.js'));
    const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(distUri, 'assets', 'index.css'));

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta
    http-equiv="Content-Security-Policy"
    content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; img-src ${webview.cspSource} data:; font-src ${webview.cspSource};"
  />
  <link rel="stylesheet" href="${styleUri}" />
  <title>Antigravity Quota Monitor</title>
</head>
<body>
  <div id="root"></div>
  <script nonce="${nonce}" type="module" src="${scriptUri}"></script>
</body>
</html>`;
  }

  dispose(): void {
    this.panel?.dispose();
    this.panel = null;
    this.onMessageEmitter.dispose();
  }
}
