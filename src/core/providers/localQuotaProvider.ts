import * as https from 'https';
import * as http from 'http';
import { MonitorConfig, QuotaSnapshot, UserModelPreferences } from '../types';
import { ModelRegistry } from '../registry';
import {
  RawModelQuotaInput,
  collapseIdenticalTierVariants,
  normalizeModelQuota,
} from '../normalizer/quotaNormalizer';
import { resolveQuotaGroups } from '../normalizer/groupResolver';
import { resolveAccountPlan } from '../normalizer/planResolver';
import { DiscoveredLocalServer, LocalProcessHunter } from './localProcessHunter';

interface LocalUserStatusResponse {
  userStatus?: {
    email?: string;
    name?: string;
    planStatus?: {
      planInfo?: {
        planName?: string;
        monthlyPromptCredits?: number;
      };
      availablePromptCredits?: number;
    };
    cascadeModelConfigData?: {
      clientModelConfigs?: Array<{
        label?: string;
        modelOrAlias?: { model?: string };
        quotaInfo?: {
          remainingFraction?: number;
          resetTime?: string;
        };
        supportsImages?: boolean;
        isRecommended?: boolean;
        tagTitle?: string;
        supportedMimeTypes?: Record<string, boolean>;
      }>;
    };
  };
}

export class LocalQuotaProvider {
  private cachedServer: DiscoveredLocalServer | null = null;

  constructor(
    private readonly hunter: LocalProcessHunter,
    private readonly registry: ModelRegistry,
  ) {}

  invalidateCache(): void {
    this.cachedServer = null;
  }

  async fetchSnapshot(
    config: MonitorConfig,
    preferences: UserModelPreferences,
  ): Promise<QuotaSnapshot> {
    const server = this.cachedServer ?? (await this.hunter.discover());
    if (!server) {
      return this.offlineSnapshot('Local Antigravity language server process not detected.');
    }
    this.cachedServer = server;

    try {
      const payload = await this.callGetUserStatus(server);
      return this.parseResponse(payload, config, preferences);
    } catch (err) {
      this.cachedServer = null;
      const message = err instanceof Error ? err.message : String(err);
      return this.offlineSnapshot(`Failed to query local Antigravity server: ${message}`);
    }
  }

  private callGetUserStatus(server: DiscoveredLocalServer): Promise<LocalUserStatusResponse> {
    return new Promise((resolve, reject) => {
      const client = server.protocol === 'https' ? https : http;
      const body = JSON.stringify({
        metadata: {
          ideName: 'antigravity',
          extensionName: 'antigravity',
          locale: 'en',
        },
      });
      const req = client.request(
        {
          hostname: '127.0.0.1',
          port: server.port,
          path: '/exa.language_server_pb.LanguageServerService/GetUserStatus',
          method: 'POST',
          timeout: 10_000,
          rejectUnauthorized: false,
          agent: false,
          headers: {
            'Content-Type': 'application/json',
            'Connect-Protocol-Version': '1',
            'X-Codeium-Csrf-Token': server.csrfToken,
            'Content-Length': Buffer.byteLength(body),
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8');
            if ((res.statusCode ?? 500) >= 400) {
              reject(new Error(`HTTP ${res.statusCode}: ${text.slice(0, 200)}`));
              return;
            }
            try {
              resolve(JSON.parse(text) as LocalUserStatusResponse);
            } catch (e) {
              reject(e);
            }
          });
        },
      );
      req.on('error', reject);
      req.on('timeout', () => {
        req.destroy();
        reject(new Error('Request timed out'));
      });
      req.write(body);
      req.end();
    });
  }

  parseResponse(
    data: LocalUserStatusResponse,
    config: MonitorConfig,
    preferences: UserModelPreferences,
    now: Date = new Date(),
  ): QuotaSnapshot {
    const userStatus = data.userStatus;
    const rawConfigs = userStatus?.cascadeModelConfigData?.clientModelConfigs ?? [];

    const allModels = rawConfigs
      .filter((item) => {
        const id = item.modelOrAlias?.model ?? item.label ?? '';
        return Boolean(id) && !this.registry.isHiddenModel(id, { model: id });
      })
      .map((item) => {
        const input: RawModelQuotaInput = {
          modelId: item.modelOrAlias?.model || item.label || 'unknown',
          label: item.label,
          remainingFraction: item.quotaInfo?.remainingFraction,
          resetTime: item.quotaInfo?.resetTime,
          supportsImages: item.supportsImages,
          isRecommended: item.isRecommended,
          tagTitle: item.tagTitle,
          supportedMimeTypes: item.supportedMimeTypes,
        };
        return normalizeModelQuota(input, this.registry, now);
      });

    const collapsed = collapseIdenticalTierVariants(allModels);
    const visibleSet = new Set(preferences.visibleModels.map((m) => m.toLowerCase()));
    const models =
      visibleSet.size > 0
        ? collapsed.filter(
            (m) =>
              visibleSet.has(m.modelId.toLowerCase()) ||
              (m.catalogId && visibleSet.has(m.catalogId.toLowerCase())),
          )
        : collapsed;

    const groups = resolveQuotaGroups(
      models,
      {
        warningThreshold: config.warningThreshold,
        criticalThreshold: config.criticalThreshold,
      },
      preferences.customGroupNames,
    );

    const monthly = userStatus?.planStatus?.planInfo?.monthlyPromptCredits;
    const available = userStatus?.planStatus?.availablePromptCredits;
    const promptCredits =
      typeof monthly === 'number' && monthly > 0 && typeof available === 'number'
        ? {
            available,
            monthly,
            remainingPercentage: Math.round((available / monthly) * 100),
            usedPercentage: Math.round(((monthly - available) / monthly) * 100),
          }
        : undefined;

    const plan = resolveAccountPlan(
      {
        tierName: userStatus?.planStatus?.planInfo?.planName,
        isPaid: Boolean(monthly && monthly > 0),
      },
      groups,
    );

    return {
      timestampIso: now.toISOString(),
      source: 'local',
      isConnected: true,
      plan,
      promptCredits,
      accountEmail: userStatus?.email,
      userInfo: {
        email: userStatus?.email,
        name: userStatus?.name,
        tier: plan.tierLabel,
      },
      models,
      allModels,
      groups,
    };
  }

  private offlineSnapshot(errorMessage: string): QuotaSnapshot {
    return {
      timestampIso: new Date().toISOString(),
      source: 'local',
      isConnected: false,
      errorMessage,
      models: [],
      allModels: [],
      groups: [],
    };
  }
}
