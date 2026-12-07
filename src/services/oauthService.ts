import * as vscode from 'vscode';
import * as http from 'http';
import * as crypto from 'crypto';
import { URL } from 'url';
import { LogService } from './logService';

const CLIENT_SECRET_STORAGE_KEY = 'agMonitor.googleOAuthClient';
const OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/cloud-platform',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
  'https://www.googleapis.com/auth/cclog',
  'https://www.googleapis.com/auth/experimentsandconfigs',
];

const AUTH_URL = 'https://accounts.google.com/o/oauth2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const USERINFO_URL = 'https://www.googleapis.com/oauth2/v2/userinfo';

const CALLBACK_PORT_START = 11461;
const CALLBACK_PORT_RANGE = 80;
const AUTH_TIMEOUT_MS = 5 * 60 * 1000;

export interface StoredOAuthCredential {
  email: string;
  name?: string;
  oauthClientId?: string;
  accessToken: string;
  refreshToken: string;
  expiresAtIso: string;
  projectId?: string;
}

interface DesktopOAuthClient {
  client_id: string;
  client_secret: string;
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface UserInfoResponse {
  email?: string;
  name?: string;
}

export class GoogleOAuthService {
  private activeServer: http.Server | null = null;
  private cancelCurrent: (() => void) | null = null;

  constructor(
    private readonly logger: LogService,
    private readonly secrets: Pick<vscode.SecretStorage, 'get' | 'store' | 'delete'>,
    private readonly translate: (key: string) => string,
  ) {}

  async importClient(): Promise<boolean> {
    return Boolean(await this.pickAndStoreClient());
  }

  async removeClient(): Promise<void> {
    await this.secrets.delete(CLIENT_SECRET_STORAGE_KEY);
  }

  async isClientCurrent(cred: StoredOAuthCredential): Promise<boolean> {
    if (!cred.oauthClientId) {
      return !cred.refreshToken;
    }
    const client = await this.readClient();
    return client?.client_id === cred.oauthClientId;
  }

  private async readClient(): Promise<DesktopOAuthClient | undefined> {
    const raw = await this.secrets.get(CLIENT_SECRET_STORAGE_KEY);
    return parseDesktopClient(raw);
  }

  private async pickAndStoreClient(): Promise<DesktopOAuthClient | undefined> {
    const selection = await vscode.window.showOpenDialog({
      canSelectMany: false,
      filters: { JSON: ['json'] },
      openLabel: this.translate('oauth.importFile'),
    });
    if (!selection?.[0]) {
      return undefined;
    }

    let raw: string;
    try {
      raw = Buffer.from(await vscode.workspace.fs.readFile(selection[0])).toString('utf8');
    } catch {
      throw new Error(this.translate('oauth.readClientFailed'));
    }
    const client = parseDesktopClient(raw);
    if (!client) {
      throw new Error(this.translate('oauth.invalidClient'));
    }

    await this.secrets.store(CLIENT_SECRET_STORAGE_KEY, JSON.stringify({ installed: client }));
    return client;
  }

  cancel(): void {
    if (this.cancelCurrent) {
      this.cancelCurrent();
      this.cancelCurrent = null;
    }
    this.stopServer();
  }

  /**
   * Launches browser-based Google OAuth 2.0 sign-in with local callback server.
   */
  async signInWithGoogle(): Promise<StoredOAuthCredential | undefined> {
    this.cancel();
    const client = (await this.readClient()) ?? (await this.pickAndStoreClient());
    if (!client) {
      return undefined;
    }

    const state = crypto.randomBytes(24).toString('hex');
    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    const { port, codePromise } = await this.startCallbackServer(state);
    const redirectUri = `http://127.0.0.1:${port}`;

    const params = new URLSearchParams({
      client_id: client.client_id,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: OAUTH_SCOPES.join(' '),
      access_type: 'offline',
      prompt: 'consent select_account',
      include_granted_scopes: 'true',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state,
    });

    const authUrl = `${AUTH_URL}?${params.toString()}`;
    this.logger.info(`[OAuth] Opening Google sign-in in browser (callback port ${port})`);
    const cancelSignIn = this.cancelCurrent;

    try {
      const opened = await vscode.env.openExternal(vscode.Uri.parse(authUrl));
      if (!opened) {
        await vscode.env.clipboard.writeText(authUrl);
        void vscode.window.showWarningMessage(
          '無法自動開啟瀏覽器，已將 Google 登入連結複製到剪貼簿，請貼至瀏覽器完成授權。',
        );
      } else {
        void vscode.window
          .showInformationMessage(
            '已開啟瀏覽器進行 Google (Gmail) 登入授權，完成後將自動返回。',
            '取消登入',
          )
          .then((choice) => {
            if (choice === '取消登入' && this.cancelCurrent === cancelSignIn) {
              this.cancel();
            }
          });
      }

      const code = await codePromise;
      const tokenData = await this.exchangeCodeForToken(client, code, redirectUri, verifier);
      if (!tokenData.access_token) {
        throw new Error(tokenData.error_description || tokenData.error || 'No access token returned');
      }

      const userInfo = await this.fetchUserInfo(tokenData.access_token);
      if (!userInfo.email) {
        throw new Error('Unable to retrieve Gmail address from Google account.');
      }

      const expiresInSec = tokenData.expires_in ?? 3600;
      const expiresAtIso = new Date(Date.now() + expiresInSec * 1000).toISOString();

      this.logger.info(`[OAuth] Successfully signed in as ${userInfo.email}`);
      return {
        email: userInfo.email.trim().toLowerCase(),
        name: userInfo.name?.trim(),
        oauthClientId: client.client_id,
        accessToken: tokenData.access_token,
        refreshToken: tokenData.refresh_token || '',
        expiresAtIso,
      };
    } finally {
      this.cancel();
    }
  }

  /**
   * Refreshes an expired access token using the stored refresh_token.
   */
  async refreshCredential(cred: StoredOAuthCredential): Promise<StoredOAuthCredential> {
    if (!cred.refreshToken) {
      throw new Error('No refresh token available. Please sign in with Google again.');
    }
    const client = await this.readClient();
    if (!client || cred.oauthClientId !== client.client_id) {
      throw new Error(this.translate('oauth.signInAgain'));
    }

    const body = new URLSearchParams({
      client_id: client.client_id,
      client_secret: client.client_secret,
      refresh_token: cred.refreshToken,
      grant_type: 'refresh_token',
    });

    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(15_000),
    });

    const data = (await res.json()) as TokenResponse;
    if (!res.ok || !data.access_token) {
      throw new Error(data.error_description || data.error || `Token refresh failed (${res.status})`);
    }

    const expiresInSec = data.expires_in ?? 3600;
    return {
      ...cred,
      accessToken: data.access_token,
      refreshToken: data.refresh_token || cred.refreshToken,
      expiresAtIso: new Date(Date.now() + expiresInSec * 1000).toISOString(),
    };
  }

  private async exchangeCodeForToken(
    client: DesktopOAuthClient,
    code: string,
    redirectUri: string,
    verifier: string,
  ): Promise<TokenResponse> {
    const body = new URLSearchParams({
      client_id: client.client_id,
      client_secret: client.client_secret,
      code,
      code_verifier: verifier,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
    });

    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(15_000),
    });

    const data = (await res.json()) as TokenResponse;
    if (!res.ok) {
      throw new Error(data.error_description || data.error || `HTTP ${res.status}`);
    }
    return data;
  }

  private async fetchUserInfo(accessToken: string): Promise<UserInfoResponse> {
    const res = await fetch(USERINFO_URL, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      throw new Error(`Failed to fetch Google profile (HTTP ${res.status})`);
    }
    return (await res.json()) as UserInfoResponse;
  }

  private startCallbackServer(
    expectedState: string,
  ): Promise<{ port: number; codePromise: Promise<string> }> {
    return new Promise((resolveStart, rejectStart) => {
      let resolveCode!: (code: string) => void;
      let rejectCode!: (err: Error) => void;
      let timeoutHandle: NodeJS.Timeout | null = null;

      const codePromise = new Promise<string>((res, rej) => {
        resolveCode = res;
        rejectCode = rej;
      });
      // The callback can fail while the editor is still opening the browser.
      void codePromise.catch(() => undefined);

      this.cancelCurrent = () => {
        if (timeoutHandle) {
          clearTimeout(timeoutHandle);
        }
        rejectCode(new Error('Google sign-in cancelled.'));
      };

      let port = CALLBACK_PORT_START;
      let attempts = 0;

      const tryListen = () => {
        if (attempts >= CALLBACK_PORT_RANGE) {
          rejectStart(new Error('No available localhost port for OAuth callback.'));
          return;
        }

        const server = http.createServer((req, res) => {
          const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${port}`);
          if (reqUrl.pathname === '/favicon.ico') {
            res.writeHead(204);
            res.end();
            return;
          }
          const code = reqUrl.searchParams.get('code');
          const state = reqUrl.searchParams.get('state');
          const error = reqUrl.searchParams.get('error');

          if (error && state === expectedState) {
            res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(buildCallbackHtml(false, 'Google 授權失敗，請回到編輯器查看訊息。'));
            if (timeoutHandle) {
              clearTimeout(timeoutHandle);
            }
            rejectCode(new Error(this.translate('oauth.authorizationFailed')));
            return;
          }

          if (code && state === expectedState) {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(buildCallbackHtml(true, 'Google 帳號授權成功！你可以關閉此分頁並返回 Antigravity IDE。'));
            if (timeoutHandle) {
              clearTimeout(timeoutHandle);
            }
            resolveCode(code);
            return;
          }

          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(buildCallbackHtml(false, '無效的授權請求，請回到編輯器重新發起登入。'));
        });

        server.once('error', (err: NodeJS.ErrnoException) => {
          if (err.code === 'EADDRINUSE') {
            port += 1;
            attempts += 1;
            tryListen();
          } else {
            rejectStart(err);
          }
        });

        server.listen(port, '127.0.0.1', () => {
          this.activeServer = server;
          timeoutHandle = setTimeout(() => {
            this.stopServer();
            rejectCode(new Error('Google sign-in timed out after 5 minutes.'));
          }, AUTH_TIMEOUT_MS);
          resolveStart({ port, codePromise });
        });
      };

      tryListen();
    });
  }

  private stopServer(): void {
    if (this.activeServer) {
      this.activeServer.close();
      this.activeServer = null;
    }
  }
}

function parseDesktopClient(raw: string | undefined): DesktopOAuthClient | undefined {
  if (!raw) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(raw) as { installed?: Partial<DesktopOAuthClient> } | null;
    const { client_id, client_secret } = parsed?.installed ?? {};
    if (typeof client_id === 'string' && client_id.trim() &&
        typeof client_secret === 'string' && client_secret.trim()) {
      return { client_id: client_id.trim(), client_secret: client_secret.trim() };
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function buildCallbackHtml(success: boolean, message: string): string {
  const accent = success ? '#10b981' : '#ef4444';
  const title = success ? '授權完成 · Antigravity Quota Monitor' : '授權失敗 · Antigravity Quota Monitor';
  return `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
  <meta charset="utf-8" />
  <title>${title}</title>
  <style>
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #0d1117; color: #e6edf3; font-family: -apple-system, BlinkMacSystemFont, 'Inter', sans-serif; }
    .box { max-width: 420px; padding: 32px; border-radius: 10px; background: #161b22; border: 1px solid rgba(240,246,252,0.12); text-align: center; }
    .dot { width: 12px; height: 12px; border-radius: 50%; background: ${accent}; display: inline-block; margin-bottom: 12px; }
    h1 { margin: 0 0 10px; font-size: 18px; }
    p { margin: 0; font-size: 14px; color: #8b949e; line-height: 1.6; }
  </style>
</head>
<body>
  <div class="box">
    <span class="dot"></span>
    <h1>${success ? 'Google 登入成功' : 'Google 登入失敗'}</h1>
    <p>${message}</p>
  </div>
  ${success ? '<script>setTimeout(() => window.close(), 1800);</script>' : ''}
</body>
</html>`;
}
