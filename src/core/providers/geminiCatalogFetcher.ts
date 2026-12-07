import { LiveGeminiModelEntry, ModelRegistry } from '../registry';

interface GeminiModelsListResponse {
  models?: LiveGeminiModelEntry[];
  nextPageToken?: string;
}

/**
 * Fetches the live model list from Google's official Gemini API (`GET /v1beta/models`)
 * when the user configures an optional `agMonitor.geminiApiKey`.
 */
export async function syncLiveGeminiCatalog(
  apiKey: string,
  registry: ModelRegistry,
): Promise<{ syncedCount: number; modelIds: string[] }> {
  const trimmedKey = apiKey.trim();
  if (!trimmedKey) {
    return { syncedCount: 0, modelIds: [] };
  }

  const collected: LiveGeminiModelEntry[] = [];
  let pageToken: string | undefined;

  for (let page = 0; page < 5; page += 1) {
    const url = new URL('https://generativelanguage.googleapis.com/v1beta/models');
    url.searchParams.set('pageSize', '100');
    if (pageToken) {
      url.searchParams.set('pageToken', pageToken);
    }

    const res = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        'x-goog-api-key': trimmedKey,
      },
      signal: AbortSignal.timeout(10_000),
    });

    if (!res.ok) {
      throw new Error(`Gemini API models.list failed with HTTP ${res.status}`);
    }

    const body = (await res.json()) as GeminiModelsListResponse;
    if (Array.isArray(body.models)) {
      collected.push(...body.models);
    }
    if (!body.nextPageToken) {
      break;
    }
    pageToken = body.nextPageToken;
  }

  const syncedCount = registry.mergeLiveGeminiModels(collected);
  return {
    syncedCount,
    modelIds: collected.map((m) => m.name.replace(/^models\//i, '')),
  };
}
