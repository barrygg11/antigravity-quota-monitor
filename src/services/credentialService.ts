import * as vscode from 'vscode';
import { AccountProfile } from '../core/types';
import { CloudCodeAuthToken } from '../core/providers/cloudCodeProvider';
import { GoogleOAuthService, StoredOAuthCredential } from './oauthService';

const ACCOUNTS_INDEX_KEY = 'agMonitor.accountsIndex';
const ACTIVE_ACCOUNT_KEY = 'agMonitor.activeAccount';
const CRED_SECRET_PREFIX = 'agMonitor.oauthCred.';
const EXPIRY_BUFFER_MS = 5 * 60 * 1000;

export class CredentialService {
  private readonly onDidChangeEmitter = new vscode.EventEmitter<void>();
  readonly onDidChange = this.onDidChangeEmitter.event;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly oauth: GoogleOAuthService,
  ) {}

  getAccounts(): AccountProfile[] {
    const accounts = this.context.globalState.get<AccountProfile[]>(ACCOUNTS_INDEX_KEY, []);
    const activeEmail = this.getActiveAccountEmail();
    return accounts.map((acc) => ({
      ...acc,
      isActive: acc.email.toLowerCase() === activeEmail?.toLowerCase(),
    }));
  }

  getActiveAccountEmail(): string | undefined {
    return this.context.globalState.get<string>(ACTIVE_ACCOUNT_KEY);
  }

  async saveOAuthCredential(cred: StoredOAuthCredential, label?: string): Promise<void> {
    const normalized = cred.email.trim().toLowerCase();
    await this.context.secrets.store(
      `${CRED_SECRET_PREFIX}${normalized}`,
      JSON.stringify({ ...cred, email: normalized }),
    );

    const existingAll = this.getAccounts();
    const prev = existingAll.find((a) => a.email.toLowerCase() === normalized);
    const existing = existingAll.filter((a) => a.email.toLowerCase() !== normalized);
    const next: AccountProfile[] = [
      ...existing,
      {
        email: normalized,
        label: label?.trim() || cred.name || prev?.label || undefined,
        tier: prev?.tier,
        tierKind: prev?.tierKind,
        isActive: true,
        source: 'oauth',
        lastSyncedIso: new Date().toISOString(),
      },
    ];

    await this.context.globalState.update(ACCOUNTS_INDEX_KEY, next);
    await this.context.globalState.update(ACTIVE_ACCOUNT_KEY, normalized);
    this.onDidChangeEmitter.fire();
  }

  async saveAccount(email: string, accessToken: string, label?: string): Promise<void> {
    await this.saveOAuthCredential(
      {
        email: email.trim().toLowerCase(),
        accessToken: accessToken.trim(),
        refreshToken: '',
        expiresAtIso: new Date(Date.now() + 3600 * 1000).toISOString(),
      },
      label,
    );
  }

  async setActiveAccount(email: string): Promise<void> {
    const normalized = email.trim().toLowerCase();
    await this.context.globalState.update(ACTIVE_ACCOUNT_KEY, normalized);
    this.onDidChangeEmitter.fire();
  }

  async removeAccount(email: string): Promise<void> {
    const normalized = email.trim().toLowerCase();
    await this.context.secrets.delete(`${CRED_SECRET_PREFIX}${normalized}`);
    const remaining = this.getAccounts().filter((a) => a.email.toLowerCase() !== normalized);
    await this.context.globalState.update(ACCOUNTS_INDEX_KEY, remaining);

    if (this.getActiveAccountEmail()?.toLowerCase() === normalized) {
      await this.context.globalState.update(ACTIVE_ACCOUNT_KEY, remaining[0]?.email);
    }
    this.onDidChangeEmitter.fire();
  }

  async updateAccountMeta(
    email: string,
    meta: { tier?: string; tierKind?: import('../core/types').PlanTierKind },
  ): Promise<void> {
    const normalized = email.trim().toLowerCase();
    const accounts = this.getAccounts();
    let changed = false;
    const next = accounts.map((acc) => {
      if (acc.email.toLowerCase() !== normalized) {
        return acc;
      }
      if (acc.tier === meta.tier && acc.tierKind === meta.tierKind) {
        return acc;
      }
      changed = true;
      return {
        ...acc,
        tier: meta.tier,
        tierKind: meta.tierKind,
        lastSyncedIso: new Date().toISOString(),
      };
    });
    if (changed) {
      await this.context.globalState.update(ACCOUNTS_INDEX_KEY, next);
      this.onDidChangeEmitter.fire();
    }
  }

  async updateProjectId(email: string, projectId: string): Promise<void> {
    const normalized = email.trim().toLowerCase();
    const raw = await this.context.secrets.get(`${CRED_SECRET_PREFIX}${normalized}`);
    if (!raw) {
      return;
    }
    try {
      const cred = JSON.parse(raw) as StoredOAuthCredential;
      if (cred.projectId === projectId) {
        return;
      }
      await this.context.secrets.store(
        `${CRED_SECRET_PREFIX}${normalized}`,
        JSON.stringify({ ...cred, projectId }),
      );
    } catch {
      // Ignore malformed stored secret
    }
  }

  async getActiveToken(forceRefresh = false): Promise<CloudCodeAuthToken | null> {
    const email = this.getActiveAccountEmail() ?? this.getAccounts()[0]?.email;
    return this.getTokenForAccount(email, forceRefresh);
  }

  async getTokenForAccount(
    targetEmail?: string,
    forceRefresh = false,
  ): Promise<CloudCodeAuthToken | null> {
    const email = targetEmail?.trim() || this.getActiveAccountEmail() || this.getAccounts()[0]?.email;
    if (!email) {
      return null;
    }

    const raw = await this.context.secrets.get(`${CRED_SECRET_PREFIX}${email.toLowerCase()}`);
    if (!raw) {
      return null;
    }

    let cred: StoredOAuthCredential;
    try {
      cred = JSON.parse(raw) as StoredOAuthCredential;
    } catch {
      return null;
    }

    if (!(await this.oauth.isClientCurrent(cred))) {
      return null;
    }

    const expiresAtMs = Date.parse(cred.expiresAtIso);
    const shouldRefresh =
      forceRefresh ||
      !Number.isFinite(expiresAtMs) ||
      expiresAtMs - Date.now() < EXPIRY_BUFFER_MS;

    if (cred.refreshToken && shouldRefresh) {
      try {
        cred = await this.oauth.refreshCredential(cred);
        await this.context.secrets.store(
          `${CRED_SECRET_PREFIX}${email.toLowerCase()}`,
          JSON.stringify(cred),
        );
      } catch {
        if (forceRefresh) {
          return null;
        }
      }
    }

    if (!cred.accessToken) {
      return null;
    }

    return {
      email: cred.email,
      accessToken: cred.accessToken,
      projectId: cred.projectId,
    };
  }

  dispose(): void {
    this.onDidChangeEmitter.dispose();
  }
}
