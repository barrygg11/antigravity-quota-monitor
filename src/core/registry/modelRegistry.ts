import { GeminiModelSpec, ModelFamily } from '../types';
import { INTERNAL_MODEL_BLACKLIST, LATEST_GEMINI_CATALOG } from './geminiCatalog';

export interface RawApiModelEntry {
  displayName?: string;
  model?: string;
  disabled?: boolean;
  isInternal?: boolean;
}

export interface RawApiSortGroup {
  modelIds?: string[];
}

export interface RawApiModelSort {
  displayName?: string;
  groups?: RawApiSortGroup[];
}

export interface RawApiCatalogResponse {
  models?: Record<string, RawApiModelEntry>;
  agentModelSorts?: RawApiModelSort[];
}

export interface LiveGeminiModelEntry {
  name: string; // e.g. "models/gemini-4-neon"
  displayName?: string;
  description?: string;
  inputTokenLimit?: number;
  outputTokenLimit?: number;
  supportedGenerationMethods?: string[];
}

/**
 * Dynamic Model Registry:
 * - Ships with the Dec 2026 Gemini 4 / 3.8 / 3.5 catalog for rich capability metadata.
 * - Accepts live updates from Gemini REST API (`GET /v1beta/models`).
 * - Treats Antigravity official API responses as the single source of truth for ordering & visibility.
 */
export class ModelRegistry {
  private readonly specsById = new Map<string, GeminiModelSpec>();
  private readonly aliasToId = new Map<string, string>();
  private readonly blacklist: ReadonlySet<string>;

  constructor(
    initialCatalog: readonly GeminiModelSpec[] = LATEST_GEMINI_CATALOG,
    blacklist: ReadonlySet<string> = INTERNAL_MODEL_BLACKLIST,
  ) {
    this.blacklist = blacklist;
    for (const spec of initialCatalog) {
      this.registerSpec(spec);
    }
  }

  registerSpec(spec: GeminiModelSpec): void {
    const normalizedId = spec.id.toLowerCase();
    this.specsById.set(normalizedId, spec);
    this.aliasToId.set(normalizedId, normalizedId);
    this.aliasToId.set(spec.displayName.toLowerCase(), normalizedId);

    for (const alias of spec.aliases ?? []) {
      this.aliasToId.set(alias.toLowerCase(), normalizedId);
    }
    for (const placeholder of spec.placeholderIds ?? []) {
      this.aliasToId.set(placeholder.toLowerCase(), normalizedId);
    }
  }

  /**
   * Merge live models fetched from Google Gemini API `GET /v1beta/models`.
   */
  mergeLiveGeminiModels(entries: LiveGeminiModelEntry[]): number {
    let addedOrUpdated = 0;
    for (const entry of entries) {
      const id = entry.name.replace(/^models\//i, '').trim();
      if (!id) {
        continue;
      }
      const existing = this.resolveSpec(id);
      const family = existing?.family ?? inferModelFamily(id, entry.displayName);
      const tier = existing?.tier ?? inferTier(id, family);
      const powerLevel =
        existing?.powerLevel ??
        (tier === 'frontier'
          ? 'high'
          : tier === 'lite'
            ? 'low'
            : tier === 'specialized'
              ? 'specialized'
              : 'medium');
      const merged: GeminiModelSpec = {
        id,
        displayName: entry.displayName?.trim() || existing?.displayName || formatModelLabel(id),
        family,
        tier,
        rank: existing?.rank ?? (powerLevel === 'high' ? 15 : powerLevel === 'medium' ? 16 : powerLevel === 'low' ? 17 : 35),
        powerLevel,
        useCase: existing?.useCase ?? {
          'zh-tw': '動態同步模型',
          'zh-cn': '动态同步模型',
          en: 'Live Synced Model',
        },
        role: entry.description?.trim() || existing?.role || 'Gemini API model',
        roleI18n: existing?.roleI18n,
        aliases: existing?.aliases,
        placeholderIds: existing?.placeholderIds,
        isDefaultMonitored: existing?.isDefaultMonitored ?? (family === 'gemini-4' || family === 'gemini-3.8'),
        capabilities: {
          ...existing?.capabilities,
          contextWindow: entry.inputTokenLimit ?? existing?.capabilities.contextWindow,
          maxOutputTokens: entry.outputTokenLimit ?? existing?.capabilities.maxOutputTokens,
        },
      };
      this.registerSpec(merged);
      addedOrUpdated += 1;
    }
    return addedOrUpdated;
  }

  getAllSpecs(): GeminiModelSpec[] {
    return Array.from(this.specsById.values());
  }

  getDefaultMonitoredSpecs(): GeminiModelSpec[] {
    return this.getAllSpecs().filter((s) => s.isDefaultMonitored && !s.deprecated);
  }

  resolveSpec(modelIdOrLabel?: string, displayName?: string): GeminiModelSpec | undefined {
    const candidates = [modelIdOrLabel, displayName]
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0);

    for (const raw of candidates) {
      const cleaned = raw.replace(/^models\//i, '').trim().toLowerCase();
      const exact = this.aliasToId.get(cleaned);
      if (exact) {
        return this.specsById.get(exact);
      }

      // Strip thinking tier suffixes like " (High)", "-high", " (Medium)"
      const base = cleaned
        .replace(/\s*\((?:xhigh|high|medium|low|thinking)\)\s*$/i, '')
        .replace(/-(?:xhigh|high|medium|low)$/i, '')
        .trim();
      const byBase = this.aliasToId.get(base);
      if (byBase) {
        return this.specsById.get(byBase);
      }

      // Match space-separated names to kebab-case ids (e.g. "Gemini 4 Neon" -> "gemini-4-neon")
      const slug = base.replace(/\s+/g, '-');
      const bySlug = this.aliasToId.get(slug);
      if (bySlug) {
        return this.specsById.get(bySlug);
      }

      // Match codename variants such as "gemini-4-hydrogen-sonar" -> "gemini-4-hydrogen"
      for (const [specId, spec] of this.specsById.entries()) {
        if (slug.startsWith(`${specId}-`)) {
          return spec;
        }
      }
    }

    return undefined;
  }

  isHiddenModel(modelKey: string, entry: RawApiModelEntry): boolean {
    if (entry.disabled || entry.isInternal) {
      return true;
    }
    if (entry.model && this.blacklist.has(entry.model)) {
      return true;
    }
    if (!entry.model && this.blacklist.has(modelKey)) {
      return true;
    }
    return false;
  }

  /**
   * Resolve display ordering using official agentModelSorts first, then append any
   * newly-released models present in `models` that haven't entered sorts yet.
   */
  resolveOrderedModelKeys(response: RawApiCatalogResponse): string[] {
    const modelMap = response.models;
    if (!modelMap) {
      return [];
    }

    const ordered: string[] = [];
    const seen = new Set<string>();

    const accept = (key: string): void => {
      const entry = modelMap[key];
      if (!entry || seen.has(key) || this.isHiddenModel(key, entry)) {
        return;
      }
      seen.add(key);
      ordered.push(key);
    };

    for (const sort of response.agentModelSorts ?? []) {
      for (const group of sort.groups ?? []) {
        for (const id of group.modelIds ?? []) {
          accept(id);
        }
      }
    }

    for (const key of Object.keys(modelMap)) {
      accept(key);
    }

    return ordered;
  }
}

export function inferModelFamily(modelId: string, label?: string): ModelFamily {
  const text = `${modelId} ${label ?? ''}`.toLowerCase();
  if (/gemini[-\s]*4\b|argon|carbon|neon|hydrogen|model_placeholder_m41[789]/.test(text)) {
    return 'gemini-4';
  }
  if (/gemini[-\s]*3\.8\b/.test(text)) {
    return 'gemini-3.8';
  }
  if (/gemini[-\s]*3\.5\b/.test(text)) {
    return 'gemini-3.5';
  }
  if (/gemini[-\s]*(?:decision|embedding|robotics)|lyria/.test(text)) {
    return 'gemini-specialized';
  }
  if (/claude|sonnet|opus|haiku/.test(text)) {
    return 'claude';
  }
  if (/gpt|openai|o1|o3|o4/.test(text)) {
    return 'openai';
  }
  return 'other';
}

function inferTier(id: string, family: ModelFamily): GeminiModelSpec['tier'] {
  if (family === 'gemini-4') {
    return /live/.test(id) ? 'specialized' : 'frontier';
  }
  if (/lite/.test(id)) {
    return 'lite';
  }
  if (/tts|transcribe|embedding|decision|robotics|lyria/.test(id)) {
    return 'specialized';
  }
  return 'workhorse';
}

function formatModelLabel(id: string): string {
  return id
    .split(/[-_]+/)
    .map((part) => (part.length > 0 ? part[0].toUpperCase() + part.slice(1) : part))
    .join(' ');
}
