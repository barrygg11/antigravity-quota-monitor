import type { SecretStorage } from 'vscode';
import { createHash } from 'node:crypto';
import { get } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LogService } from './logService';
import { GoogleOAuthService, type StoredOAuthCredential } from './oauthService';

const { showOpenDialog, readFile, openExternal } = vi.hoisted(() => ({
  showOpenDialog: vi.fn(),
  readFile: vi.fn(),
  openExternal: vi.fn(),
}));

vi.mock('vscode', () => ({
  Uri: { parse: (value: string) => value },
  env: { openExternal },
  window: { showOpenDialog, showInformationMessage: vi.fn(async () => undefined) },
  workspace: { fs: { readFile } },
}));

const desktopClient = { client_id: 'desktop-client', client_secret: 'local-test-value' };
const signedIn: StoredOAuthCredential = {
  email: 'test@example.com',
  oauthClientId: desktopClient.client_id,
  accessToken: 'old-token',
  refreshToken: 'test-refresh-token',
  expiresAtIso: new Date(0).toISOString(),
};

function setup() {
  const values = new Map<string, string>();
  const secrets: Pick<SecretStorage, 'get' | 'store' | 'delete'> = {
    get: async (key: string) => values.get(key),
    store: async (key: string, value: string) => {
      values.set(key, value);
    },
    delete: async (key: string) => {
      values.delete(key);
    },
  };
  const logger = { info: vi.fn() } as unknown as LogService;
  const oauth = new GoogleOAuthService(logger, secrets, (key) => key);
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
    Response.json({ access_token: 'new-token' }),
  );
  vi.stubGlobal('fetch', fetchMock);
  return { oauth, fetchMock };
}

function selectClientFile(content: unknown) {
  showOpenDialog.mockResolvedValue(['local-file']);
  readFile.mockResolvedValue(Buffer.from(JSON.stringify(content)));
}

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

describe('local Google OAuth client', () => {
  it('uses the imported client and PKCE when exchanging the browser callback code', async () => {
    const { oauth, fetchMock } = setup();
    selectClientFile({ installed: desktopClient });
    fetchMock
      .mockResolvedValueOnce(Response.json({ access_token: 'new-token', refresh_token: 'new-refresh' }))
      .mockResolvedValueOnce(Response.json({ email: 'test@example.com' }));
    openExternal.mockImplementation(async (url: string) => {
      const authorization = new URL(url);
      const callback = new URL(authorization.searchParams.get('redirect_uri')!);
      callback.searchParams.set('state', authorization.searchParams.get('state')!);
      callback.searchParams.set('code', 'test-authorization-code');
      await new Promise<void>((resolve, reject) => {
        get(callback, (response) => {
          response.resume();
          response.on('end', resolve);
          response.on('error', reject);
        }).on('error', reject);
      });
      return true;
    });

    await expect(oauth.signInWithGoogle()).resolves.toMatchObject({
      oauthClientId: desktopClient.client_id,
      refreshToken: 'new-refresh',
    });
    const authorization = new URL(openExternal.mock.calls[0][0]).searchParams;
    const exchange = new URLSearchParams(String(fetchMock.mock.calls[0][1]?.body));
    const challenge = createHash('sha256').update(exchange.get('code_verifier')!).digest('base64url');
    expect(authorization.get('client_id')).toBe(desktopClient.client_id);
    expect(authorization.get('code_challenge_method')).toBe('S256');
    expect(authorization.get('code_challenge')).toBe(challenge);
    expect(authorization.has('client_secret')).toBe(false);
    expect(exchange.get('client_secret')).toBe(desktopClient.client_secret);
  });

  it('ends sign-in quietly when the user cancels the initial import', async () => {
    const { oauth, fetchMock } = setup();
    showOpenDialog.mockResolvedValue(undefined);

    await expect(oauth.signInWithGoogle()).resolves.toBeUndefined();
    expect(openExternal).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a web client or malformed JSON without replacing the saved client', async () => {
    const { oauth } = setup();
    selectClientFile({ installed: desktopClient });
    await oauth.importClient();

    selectClientFile({ web: desktopClient });
    await expect(oauth.importClient()).rejects.toThrow('oauth.invalidClient');
    readFile.mockResolvedValue(Buffer.from('{'));
    await expect(oauth.importClient()).rejects.toThrow('oauth.invalidClient');
    await expect(oauth.isClientCurrent(signedIn)).resolves.toBe(true);
  });

  it('refreshes with the imported client and stops when it is removed', async () => {
    const { oauth, fetchMock } = setup();
    selectClientFile({ installed: desktopClient });
    await expect(oauth.importClient()).resolves.toBe(true);

    await expect(oauth.refreshCredential(signedIn)).resolves.toMatchObject({
      accessToken: 'new-token',
    });
    const body = new URLSearchParams(String(fetchMock.mock.calls[0][1]?.body));
    expect(body.get('client_id')).toBe(desktopClient.client_id);
    expect(body.get('client_secret')).toBe(desktopClient.client_secret);

    await oauth.removeClient();
    await expect(oauth.isClientCurrent(signedIn)).resolves.toBe(false);
    await expect(oauth.refreshCredential(signedIn)).rejects.toThrow('oauth.signInAgain');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('requires a fresh sign-in for old tokens and tokens from a different client', async () => {
    const { oauth, fetchMock } = setup();
    selectClientFile({ installed: desktopClient });
    await oauth.importClient();

    for (const oauthClientId of [undefined, 'other-client']) {
      const credential = { ...signedIn, oauthClientId };
      await expect(oauth.isClientCurrent(credential)).resolves.toBe(false);
      await expect(oauth.refreshCredential(credential)).rejects.toThrow('oauth.signInAgain');
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
