import type { AppInfo, ApiRequestOptions, ApiResponse, StarscreenBridge } from './types';

function createWebFallback(): StarscreenBridge {
  const fallbackInfo: AppInfo = {
    version: '1.0.0',
    electron: '-',
    chrome: '-',
    node: '-',
    platform: 'web',
    proxyBase: '',
    isDev: true,
  };
  return {
    appInfo: async () => fallbackInfo,
    apiRequest: async ({ url }: ApiRequestOptions): Promise<ApiResponse> => {
      try {
        const resp = await fetch(url);
        return { ok: resp.ok, status: resp.status, body: await resp.text() };
      } catch (err) {
        return { ok: false, status: 0, error: err instanceof Error ? err.message : '网络请求失败' };
      }
    },
    prefetchImages: async () => false,
    store: {
      get: async (key: string) => {
        try {
          const raw = window.localStorage.getItem(`starscreen:${key}`);
          return raw ? JSON.parse(raw) : undefined;
        } catch {
          return undefined;
        }
      },
      set: async (key: string, value: unknown) => {
        try {
          window.localStorage.setItem(`starscreen:${key}`, JSON.stringify(value));
          return true;
        } catch {
          return false;
        }
      },
    },
    window: {
      minimize: async () => undefined,
      toggleMaximize: async () => undefined,
      close: async () => undefined,
      isMaximized: async () => false,
      onMaximizeChange: () => () => undefined,
    },
    openExternal: async (url: string) => {
      window.open(url, '_blank', 'noopener,noreferrer');
      return true;
    },
    openDataFolder: async () => false,
  };
}

export const bridge: StarscreenBridge = window.starscreen ?? createWebFallback();

export const isElectron = typeof window !== 'undefined' && Boolean(window.starscreen);
