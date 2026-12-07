import type {
  DashboardStatePayload,
  ExtensionToWebviewMessage,
  ScheduleSaveResult,
  WebviewToExtensionMessage,
} from '../../src/ui/webview/protocol';

interface VsCodeWebviewApi {
  postMessage(message: WebviewToExtensionMessage): void;
  getState(): unknown;
  setState(state: unknown): void;
}

declare function acquireVsCodeApi(): VsCodeWebviewApi;

let cachedApi: VsCodeWebviewApi | null = null;

export function getVsCodeApi(): VsCodeWebviewApi {
  if (cachedApi) {
    return cachedApi;
  }
  if (typeof acquireVsCodeApi === 'function') {
    cachedApi = acquireVsCodeApi();
    return cachedApi;
  }
  // Standalone browser preview fallback
  cachedApi = {
    postMessage: (msg) => {
      console.info('[webview preview] postMessage:', msg);
    },
    getState: () => null,
    setState: () => {},
  };
  return cachedApi;
}

export type { DashboardStatePayload, ExtensionToWebviewMessage, ScheduleSaveResult, WebviewToExtensionMessage };
