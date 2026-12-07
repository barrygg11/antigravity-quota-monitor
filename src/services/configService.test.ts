import type { ExtensionContext } from 'vscode';
import { describe, expect, it, vi } from 'vitest';
import { ConfigService } from './configService';

vi.mock('vscode', () => ({
  EventEmitter: class {
    event = vi.fn();
    dispose() {}
  },
  workspace: {
    onDidChangeConfiguration: () => ({ dispose() {} }),
  },
}));

function makeContext(): ExtensionContext {
  const values = new Map<string, unknown>();
  return {
    globalState: {
      get: (key: string) => values.get(key),
      update: async (key: string, value: unknown) => {
        values.set(key, value);
      },
    },
  } as unknown as ExtensionContext;
}

describe('quota chart preference', () => {
  it('defaults to segmented bars when there is no stored preference', () => {
    expect(new ConfigService(makeContext()).getQuotaChartStyle()).toBe('segments');
  });

  it('remembers either chart style when the service is recreated', async () => {
    const context = makeContext();
    const service = new ConfigService(context);
    await service.setQuotaChartStyle('arcs');
    const reopened = new ConfigService(context);
    expect(reopened.getQuotaChartStyle()).toBe('arcs');

    await reopened.setQuotaChartStyle('segments');
    expect(new ConfigService(context).getQuotaChartStyle()).toBe('segments');
  });
});
