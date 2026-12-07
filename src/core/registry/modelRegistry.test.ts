import { describe, expect, it } from 'vitest';
import {
  LATEST_GEMINI_CATALOG,
  ModelRegistry,
  inferModelFamily,
  migrateUserPreferences,
} from './index';

describe('ModelRegistry & Latest Gemini Catalog', () => {
  it('ships with Gemini 4, 3.8, 3.5, and specialized models', () => {
    const registry = new ModelRegistry();
    expect(registry.resolveSpec('gemini-4-carbon')?.family).toBe('gemini-4');
    expect(registry.resolveSpec('gemini-4-argon')?.family).toBe('gemini-4');
    expect(registry.resolveSpec('gemini-4-neon')?.capabilities.thinkingLevels).toContain('xhigh');
    expect(registry.resolveSpec('gemini-4-hydrogen')?.capabilities.contextWindow).toBe(1_048_576);
    expect(registry.resolveSpec('gemini-3.8-flash')?.family).toBe('gemini-3.8');
    expect(registry.resolveSpec('gemini-3.5-flash-lite')?.tier).toBe('lite');
    expect(registry.resolveSpec('gemini-decision-1')?.family).toBe('gemini-specialized');
    expect(LATEST_GEMINI_CATALOG.length).toBeGreaterThanOrEqual(14);
  });

  it('resolves placeholder IDs, codename variants, Claude 5.5, and display labels with thinking suffixes', () => {
    const registry = new ModelRegistry();
    expect(registry.resolveSpec('MODEL_PLACEHOLDER_M417')?.id).toBe('gemini-4-argon');
    expect(registry.resolveSpec('MODEL_PLACEHOLDER_M578', 'gemini-4-hydrogen-sonar')?.id).toBe(
      'gemini-4-hydrogen',
    );
    expect(registry.resolveSpec('MODEL_PLACEHOLDER_M322', 'gemini-3.8-flash-tiered')?.id).toBe(
      'gemini-3.8-flash',
    );
    expect(
      registry.isHiddenModel('gemini-3.8-flash-tiered', { model: 'MODEL_PLACEHOLDER_M322' }),
    ).toBe(false);
    expect(registry.resolveSpec('MODEL_PLACEHOLDER_M402', 'Claude Opus 5.5 (High)')?.id).toBe(
      'claude-opus-5.5',
    );
    expect(registry.resolveSpec('MODEL_PLACEHOLDER_M404', 'Claude Sonnet 5.5 (Medium)')?.id).toBe(
      'claude-sonnet-5.5',
    );
    expect(registry.resolveSpec(undefined, 'Gemini 4 Neon (High)')?.id).toBe('gemini-4-neon');
    expect(registry.resolveSpec('gemini-4-hydrogen-xhigh')?.id).toBe('gemini-4-hydrogen');
  });

  it('appends newly released models not yet in agentModelSorts and filters hidden/blacklisted ones', () => {
    const registry = new ModelRegistry();
    const ordered = registry.resolveOrderedModelKeys({
      models: {
        'gemini-4-hydrogen': { displayName: 'Gemini 4 Hydrogen', model: 'gemini-4-hydrogen' },
        'gemini-4-carbon': { displayName: 'Gemini 4 Carbon', model: 'gemini-4-carbon' },
        'gemini-4-xenon-preview': { displayName: 'Gemini 4 Xenon Preview', model: 'gemini-4-xenon-preview' },
        'tab-complete': { displayName: 'Tab', model: 'MODEL_PLACEHOLDER_M28' },
        'internal-exp': { displayName: 'Internal', isInternal: true },
        'disabled-model': { displayName: 'Old', disabled: true },
      },
      agentModelSorts: [
        {
          displayName: 'Default',
          groups: [{ modelIds: ['gemini-4-carbon', 'gemini-4-hydrogen'] }],
        },
      ],
    });

    expect(ordered).toEqual([
      'gemini-4-carbon',
      'gemini-4-hydrogen',
      'gemini-4-xenon-preview',
    ]);
  });

  it('merges live Gemini API models into registry', () => {
    const registry = new ModelRegistry();
    const count = registry.mergeLiveGeminiModels([
      {
        name: 'models/gemini-4.5-krypton',
        displayName: 'Gemini 4.5 Krypton',
        inputTokenLimit: 2_000_000,
        outputTokenLimit: 131_072,
      },
    ]);
    expect(count).toBe(1);
    const spec = registry.resolveSpec('gemini-4.5-krypton');
    expect(spec?.displayName).toBe('Gemini 4.5 Krypton');
    expect(spec?.capabilities.contextWindow).toBe(2_000_000);
  });

  it('infers model families accurately', () => {
    expect(inferModelFamily('gemini-4-neon')).toBe('gemini-4');
    expect(inferModelFamily('gemini-3.8-flash')).toBe('gemini-3.8');
    expect(inferModelFamily('claude-sonnet-4-6')).toBe('claude');
  });

  it('migrates deprecated model preferences cleanly', () => {
    const { preferences, summary } = migrateUserPreferences({
      pinnedGroups: [],
      pinnedModels: ['MODEL_PLACEHOLDER_M7', 'gemini-3.1-pro-high', 'gemini-4-neon'],
      visibleModels: ['MODEL_PLACEHOLDER_M8'],
      groupOrder: [],
      customGroupNames: {},
    });

    expect(summary.changed).toBe(true);
    expect(preferences.pinnedModels).toEqual(['gemini-3.8-flash', 'gemini-4-neon']);
    expect(preferences.visibleModels).toEqual(['gemini-4-hydrogen']);
  });
});
