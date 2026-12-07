import { UserModelPreferences } from '../types';

export interface MigrationSummary {
  changed: boolean;
  changedFields: string[];
  replacementCounts: Record<string, number>;
}

export const DEPRECATED_MODEL_REPLACEMENTS: Readonly<Record<string, string>> = {
  // Legacy Gemini 3 Pro -> Gemini 4 / 3.8 equivalents
  MODEL_PLACEHOLDER_M7: 'gemini-3.8-flash',
  MODEL_PLACEHOLDER_M8: 'gemini-4-hydrogen',
  'gemini-3-pro-low': 'gemini-3.8-flash',
  'gemini-3-pro-high': 'gemini-4-hydrogen',
  'gemini-3.1-pro-low': 'gemini-4-hydrogen',
  'gemini-3.1-pro-high': 'gemini-4-neon',
  // Legacy Claude 4.5 -> 4.6
  MODEL_CLAUDE_4_5_SONNET: 'MODEL_PLACEHOLDER_M35',
  MODEL_CLAUDE_4_5_SONNET_THINKING: 'MODEL_PLACEHOLDER_M35',
  MODEL_PLACEHOLDER_M12: 'MODEL_PLACEHOLDER_M26',
};

const LOWER_MAP = new Map<string, string>(
  Object.entries(DEPRECATED_MODEL_REPLACEMENTS).map(([k, v]) => [k.toLowerCase(), v]),
);

function resolveReplacement(raw: string, counter: Map<string, number>): string {
  let current = raw;
  const visited = new Set<string>();
  while (current.trim()) {
    const lower = current.toLowerCase();
    if (visited.has(lower)) {
      break;
    }
    visited.add(lower);
    const next = LOWER_MAP.get(lower);
    if (!next || next === current) {
      break;
    }
    const key = `${current} -> ${next}`;
    counter.set(key, (counter.get(key) ?? 0) + 1);
    current = next;
  }
  return current;
}

function migrateList(
  list: string[],
  counter: Map<string, number>,
): { value: string[]; changed: boolean } {
  const seen = new Set<string>();
  const result: string[] = [];
  let changed = false;

  for (const item of list) {
    const next = resolveReplacement(item, counter);
    if (next !== item) {
      changed = true;
    }
    const dedupeKey = next.toLowerCase();
    if (seen.has(dedupeKey)) {
      changed = true;
      continue;
    }
    seen.add(dedupeKey);
    result.push(next);
  }
  return { value: result, changed };
}

export function migrateUserPreferences(
  prefs: UserModelPreferences,
): { preferences: UserModelPreferences; summary: MigrationSummary } {
  const counter = new Map<string, number>();
  const changedFields: string[] = [];

  const pinnedModels = migrateList(prefs.pinnedModels, counter);
  if (pinnedModels.changed) {
    changedFields.push('pinnedModels');
  }

  const visibleModels = migrateList(prefs.visibleModels, counter);
  if (visibleModels.changed) {
    changedFields.push('visibleModels');
  }

  return {
    preferences: {
      ...prefs,
      pinnedModels: pinnedModels.value,
      visibleModels: visibleModels.value,
    },
    summary: {
      changed: changedFields.length > 0,
      changedFields,
      replacementCounts: Object.fromEntries(counter.entries()),
    },
  };
}
