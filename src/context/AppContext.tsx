import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { bridge } from '../bridge';
import { BUILTIN_SOURCES, CUSTOM_SOURCE_COLORS } from '../config/sources';
import { setExplainerFilter } from '../services/api';
import type {
  AppInfo,
  CustomSource,
  FavoriteItem,
  HistoryItem,
  LiveSubscription,
  PictureRepair,
  Settings,
  SourceConfig,
  VideoItem,
} from '../types';

export const DEFAULT_SETTINGS: Settings = {
  autoNext: true,
  rememberProgress: true,
  proxyEnabled: true,
  defaultVolume: 0.85,
  playerBrightness: 1,
  playerFit: 'cover',
  playerAutoCrop: true,
  pictureRepair: { enabled: false, sharpen: 35, contrast: 104, saturation: 108, denoise: 15 },
  activeSourceId: 'ffzy',
  enabledSources: {},
  customSources: [],
  searchHistory: [],
  filterExplainers: true,
  liveSubscriptions: [],
};

interface ToastItem {
  id: number;
  message: string;
  type: 'info' | 'success' | 'warning' | 'error';
}

interface AppContextValue {
  ready: boolean;
  info: AppInfo;
  settings: Settings;
  sources: SourceConfig[];
  activeSource: SourceConfig;
  updateSettings: (patch: Partial<Settings>) => void;
  setActiveSource: (id: string) => void;
  toggleSource: (id: string) => void;
  addCustomSource: (name: string, api: string) => { ok: boolean; error?: string };
  removeCustomSource: (id: string) => void;
  favorites: FavoriteItem[];
  isFavorite: (sourceId: string, vodId: string) => boolean;
  toggleFavorite: (item: VideoItem) => void;
  removeFavorite: (key: string) => void;
  history: HistoryItem[];
  getHistory: (sourceId: string, vodId: string) => HistoryItem | undefined;
  recordHistory: (entry: Omit<HistoryItem, 'key' | 'updatedAt'>) => void;
  flushHistory: () => void;
  removeHistory: (key: string) => void;
  clearHistory: () => void;
  addSearchHistory: (keyword: string) => void;
  clearSearchHistory: () => void;
  toasts: ToastItem[];
  toast: (message: string, type?: ToastItem['type']) => void;
  proxyUrl: (url: string, referer?: string) => string;
  /** 封面图地址：经本地图片代理（磁盘缓存 + 多路并发预取），代理不可用时回退原地址 */
  imageUrl: (url: string) => string;
  /** 通知主进程按顺序并行预取封面图 */
  prefetchImages: (urls: string[]) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

function buildSources(settings: Settings): SourceConfig[] {
  const builtin: SourceConfig[] = BUILTIN_SOURCES.map((seed) => ({
    ...seed,
    enabled: settings.enabledSources[seed.id] !== false,
  }));
  const custom: SourceConfig[] = settings.customSources.map((item, index) => ({
    id: item.id,
    name: item.name,
    api: item.api,
    builtin: false,
    tag: '自定义',
    color: CUSTOM_SOURCE_COLORS[index % CUSTOM_SOURCE_COLORS.length],
    enabled: settings.enabledSources[item.id] !== false,
  }));
  return [...builtin, ...custom];
}

function ensureValidActive(settings: Settings): Settings {
  const sources = buildSources(settings);
  const enabled = sources.filter((s) => s.enabled);
  const current = enabled.find((s) => s.id === settings.activeSourceId);
  if (current) return settings;
  const nextId = enabled[0]?.id || sources[0]?.id || 'ffzy';
  return { ...settings, activeSourceId: nextId };
}

function sanitizePictureRepair(input: unknown): PictureRepair {
  const def = DEFAULT_SETTINGS.pictureRepair;
  const raw = input && typeof input === 'object' ? (input as Partial<PictureRepair>) : {};
  const num = (value: unknown, min: number, max: number, fallback: number) =>
    typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback;
  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : def.enabled,
    sharpen: num(raw.sharpen, 0, 100, def.sharpen),
    contrast: num(raw.contrast, 80, 140, def.contrast),
    saturation: num(raw.saturation, 70, 150, def.saturation),
    denoise: num(raw.denoise, 0, 100, def.denoise),
  };
}

function sanitizeSettings(input: unknown): Settings {
  const raw = input && typeof input === 'object' ? (input as Partial<Settings>) : {};
  const customSources: CustomSource[] = Array.isArray(raw.customSources)
    ? raw.customSources
        .filter(
          (item): item is CustomSource =>
            Boolean(item) &&
            typeof (item as CustomSource).id === 'string' &&
            typeof (item as CustomSource).name === 'string' &&
            typeof (item as CustomSource).api === 'string' &&
            /^https?:\/\//i.test((item as CustomSource).api)
        )
        .map((item) => ({ id: item.id, name: item.name.trim() || '自定义源', api: item.api.trim() }))
    : [];
  const liveSubscriptions: LiveSubscription[] = Array.isArray(raw.liveSubscriptions)
    ? raw.liveSubscriptions
        .filter(
          (item): item is LiveSubscription =>
            Boolean(item) &&
            typeof (item as LiveSubscription).id === 'string' &&
            typeof (item as LiveSubscription).name === 'string' &&
            typeof (item as LiveSubscription).url === 'string' &&
            /^https?:\/\//i.test((item as LiveSubscription).url)
        )
        .map((item) => ({
          id: item.id,
          name: item.name.trim() || '直播订阅',
          url: item.url.trim(),
        }))
    : [];
  const merged: Settings = {
    ...DEFAULT_SETTINGS,
    ...raw,
    autoNext: typeof raw.autoNext === 'boolean' ? raw.autoNext : DEFAULT_SETTINGS.autoNext,
    rememberProgress:
      typeof raw.rememberProgress === 'boolean' ? raw.rememberProgress : DEFAULT_SETTINGS.rememberProgress,
    proxyEnabled: typeof raw.proxyEnabled === 'boolean' ? raw.proxyEnabled : DEFAULT_SETTINGS.proxyEnabled,
    defaultVolume:
      typeof raw.defaultVolume === 'number' && raw.defaultVolume >= 0 && raw.defaultVolume <= 1
        ? raw.defaultVolume
        : DEFAULT_SETTINGS.defaultVolume,
    playerBrightness:
      typeof raw.playerBrightness === 'number' && raw.playerBrightness >= 0.5 && raw.playerBrightness <= 2
        ? Math.round(raw.playerBrightness * 100) / 100
        : DEFAULT_SETTINGS.playerBrightness,
    playerFit:
      raw.playerFit === 'cover' ||
      raw.playerFit === 'contain' ||
      raw.playerFit === 'crop169' ||
      raw.playerFit === 'crop43' ||
      raw.playerFit === 'crop219'
        ? raw.playerFit
        : DEFAULT_SETTINGS.playerFit,
    playerAutoCrop:
      typeof raw.playerAutoCrop === 'boolean' ? raw.playerAutoCrop : DEFAULT_SETTINGS.playerAutoCrop,
    pictureRepair: sanitizePictureRepair(raw.pictureRepair),
    activeSourceId: typeof raw.activeSourceId === 'string' ? raw.activeSourceId : DEFAULT_SETTINGS.activeSourceId,
    enabledSources:
      raw.enabledSources && typeof raw.enabledSources === 'object' ? { ...raw.enabledSources } : {},
    customSources,
    filterExplainers:
      typeof raw.filterExplainers === 'boolean' ? raw.filterExplainers : DEFAULT_SETTINGS.filterExplainers,
    searchHistory: Array.isArray(raw.searchHistory)
      ? raw.searchHistory.filter((x): x is string => typeof x === 'string').slice(0, 12)
      : [],
    liveSubscriptions,
  };
  return ensureValidActive(merged);
}

function sanitizeFavorites(input: unknown): FavoriteItem[] {
  if (!Array.isArray(input)) return [];
  return input.filter(
    (item): item is FavoriteItem =>
      Boolean(item) &&
      typeof (item as FavoriteItem).sourceId === 'string' &&
      typeof (item as FavoriteItem).vodId === 'string' &&
      typeof (item as FavoriteItem).name === 'string'
  );
}

function sanitizeHistory(input: unknown): HistoryItem[] {
  if (!Array.isArray(input)) return [];
  return input
    .filter(
      (item): item is HistoryItem =>
        Boolean(item) &&
        typeof (item as HistoryItem).sourceId === 'string' &&
        typeof (item as HistoryItem).vodId === 'string' &&
        typeof (item as HistoryItem).vodName === 'string'
    )
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [info, setInfo] = useState<AppInfo>({
    version: '1.0.0',
    electron: '-',
    chrome: '-',
    node: '-',
    platform: 'win32',
    proxyBase: '',
    isDev: false,
  });
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const settingsRef = useRef<Settings>(DEFAULT_SETTINGS);
  // 同步解说版过滤开关，确保子视图首次请求（fetchPage）前已生效
  setExplainerFilter(settings.filterExplainers);
  const [favorites, setFavorites] = useState<FavoriteItem[]>([]);
  const favoritesRef = useRef<FavoriteItem[]>([]);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const historyRef = useRef<HistoryItem[]>([]);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastSeq = useRef(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [storedSettings, storedFavorites, storedHistory, appInfo] = await Promise.all([
        bridge.store.get('settings').catch(() => undefined),
        bridge.store.get('favorites').catch(() => undefined),
        bridge.store.get('history').catch(() => undefined),
        bridge.appInfo().catch(() => null),
      ]);
      if (cancelled) return;

      const nextSettings = sanitizeSettings(storedSettings);
      const nextFavorites = sanitizeFavorites(storedFavorites);
      const nextHistory = sanitizeHistory(storedHistory);

      settingsRef.current = nextSettings;
      favoritesRef.current = nextFavorites;
      historyRef.current = nextHistory;

      setSettings(nextSettings);
      setFavorites(nextFavorites);
      setHistory(nextHistory);
      if (appInfo) setInfo(appInfo);
      setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const updateSettings = useCallback((patch: Partial<Settings>) => {
    const next = ensureValidActive({ ...settingsRef.current, ...patch });
    settingsRef.current = next;
    setSettings(next);
    void bridge.store.set('settings', next);
  }, []);

  const sources = useMemo(() => buildSources(settings), [settings]);
  const activeSource = useMemo(() => {
    const enabled = sources.filter((s) => s.enabled);
    return enabled.find((s) => s.id === settings.activeSourceId) || enabled[0] || sources[0];
  }, [sources, settings.activeSourceId]);

  const toast = useCallback((message: string, type: ToastItem['type'] = 'info') => {
    const id = ++toastSeq.current;
    setToasts((prev) => [...prev.slice(-3), { id, message, type }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 2800);
  }, []);

  const setActiveSource = useCallback(
    (id: string) => {
      const target = buildSources(settingsRef.current).find((s) => s.id === id);
      if (!target) {
        toast('数据源不存在', 'warning');
        return;
      }
      if (!target.enabled) {
        toast(`「${target.name}」已停用，请先在设置中启用`, 'warning');
        return;
      }
      updateSettings({ activeSourceId: id });
      toast(`已切换至「${target.name}」`, 'success');
    },
    [toast, updateSettings]
  );

  const toggleSource = useCallback(
    (id: string) => {
      const current = settingsRef.current;
      const all = buildSources(current);
      const target = all.find((s) => s.id === id);
      if (!target) return;
      const nextEnabled = !target.enabled;
      if (!nextEnabled && all.filter((s) => s.enabled && s.id !== id).length === 0) {
        toast('至少需要保留一个可用数据源', 'warning');
        return;
      }
      const enabledSources = { ...current.enabledSources, [id]: nextEnabled };
      let activeSourceId = current.activeSourceId;
      if (!nextEnabled && activeSourceId === id) {
        const fallback = all.find((s) => s.enabled && s.id !== id);
        if (fallback) activeSourceId = fallback.id;
      }
      updateSettings({ enabledSources, activeSourceId });
      toast(nextEnabled ? `已启用「${target.name}」` : `已停用「${target.name}」`, 'info');
    },
    [toast, updateSettings]
  );

  const addCustomSource = useCallback(
    (name: string, api: string): { ok: boolean; error?: string } => {
      const cleanName = name.trim();
      let cleanApi = api.trim();
      if (!cleanName) return { ok: false, error: '请输入数据源名称' };
      if (cleanName.length > 20) return { ok: false, error: '数据源名称请控制在 20 个字符以内' };
      if (!/^https?:\/\/[^\s]+$/i.test(cleanApi)) {
        return { ok: false, error: '接口地址需以 http:// 或 https:// 开头' };
      }
      if (cleanApi.endsWith('?') || cleanApi.endsWith('&')) cleanApi = cleanApi.slice(0, -1);
      const current = settingsRef.current;
      const all = buildSources(current);
      if (all.some((s) => s.api.replace(/\/+$/, '') === cleanApi.replace(/\/+$/, ''))) {
        return { ok: false, error: '该接口地址已存在' };
      }
      const id = `custom-${Date.now().toString(36)}-${Math.floor(Math.random() * 1000)}`;
      const customSources = [...current.customSources, { id, name: cleanName, api: cleanApi }];
      updateSettings({ customSources, activeSourceId: id });
      toast(`已添加数据源「${cleanName}」`, 'success');
      return { ok: true };
    },
    [toast, updateSettings]
  );

  const removeCustomSource = useCallback(
    (id: string) => {
      const current = settingsRef.current;
      const target = current.customSources.find((s) => s.id === id);
      if (!target) return;
      const customSources = current.customSources.filter((s) => s.id !== id);
      const enabledSources = { ...current.enabledSources };
      delete enabledSources[id];
      updateSettings({ customSources, enabledSources });
      toast(`已删除数据源「${target.name}」`, 'info');
    },
    [toast, updateSettings]
  );

  const isFavorite = useCallback(
    (sourceId: string, vodId: string) => {
      return favorites.some((f) => f.sourceId === sourceId && f.vodId === vodId);
    },
    [favorites]
  );

  const toggleFavorite = useCallback(
    (item: VideoItem) => {
      const key = `${item.sourceId}-${item.id}`;
      const exists = favoritesRef.current.some((f) => f.key === key);
      let next: FavoriteItem[];
      if (exists) {
        next = favoritesRef.current.filter((f) => f.key !== key);
        toast('已取消收藏', 'info');
      } else {
        next = [
          {
            key,
            sourceId: item.sourceId,
            vodId: item.id,
            name: item.name,
            pic: item.pic,
            remarks: item.remarks,
            typeName: item.typeName,
            year: item.year,
            score: item.score,
            addedAt: Date.now(),
          },
          ...favoritesRef.current,
        ];
        toast('已加入收藏', 'success');
      }
      favoritesRef.current = next;
      setFavorites(next);
      void bridge.store.set('favorites', next);
    },
    [toast]
  );

  const removeFavorite = useCallback(
    (key: string) => {
      if (!favoritesRef.current.some((f) => f.key === key)) return;
      const next = favoritesRef.current.filter((f) => f.key !== key);
      favoritesRef.current = next;
      setFavorites(next);
      void bridge.store.set('favorites', next);
      toast('已取消收藏', 'info');
    },
    [toast]
  );

  const getHistory = useCallback(
    (sourceId: string, vodId: string) => history.find((h) => h.sourceId === sourceId && h.vodId === vodId),
    [history]
  );

  const persistHistory = useCallback((list: HistoryItem[]) => {
    void bridge.store.set('history', list);
  }, []);

  const recordHistory = useCallback(
    (entry: Omit<HistoryItem, 'key' | 'updatedAt'>) => {
      const key = `${entry.sourceId}-${entry.vodId}`;
      const item: HistoryItem = { ...entry, key, updatedAt: Date.now() };
      const next = [item, ...historyRef.current.filter((h) => h.key !== key)].slice(0, 80);
      historyRef.current = next;
      persistHistory(next);
    },
    [persistHistory]
  );

  const flushHistory = useCallback(() => {
    setHistory([...historyRef.current]);
  }, []);

  const removeHistory = useCallback(
    (key: string) => {
      const next = historyRef.current.filter((h) => h.key !== key);
      historyRef.current = next;
      setHistory(next);
      persistHistory(next);
    },
    [persistHistory]
  );

  const clearHistory = useCallback(() => {
    historyRef.current = [];
    setHistory([]);
    persistHistory([]);
  }, [persistHistory]);

  const addSearchHistory = useCallback(
    (keyword: string) => {
      const kw = keyword.trim();
      if (!kw) return;
      const current = settingsRef.current.searchHistory.filter((x) => x !== kw);
      updateSettings({ searchHistory: [kw, ...current].slice(0, 12) });
    },
    [updateSettings]
  );

  const clearSearchHistory = useCallback(() => {
    updateSettings({ searchHistory: [] });
  }, [updateSettings]);

  const proxyUrl = useCallback(
    (url: string, referer = '') => {
      const base = info.proxyBase;
      if (!settings.proxyEnabled || !base) return url;
      return `${base}/media?url=${encodeURIComponent(url)}&referer=${encodeURIComponent(referer)}`;
    },
    [settings.proxyEnabled, info.proxyBase]
  );

  const imageUrl = useCallback(
    (url: string) => {
      const base = info.proxyBase;
      if (!settings.proxyEnabled || !base || !/^https?:\/\//i.test(url)) return url;
      return `${base}/img?url=${encodeURIComponent(url)}`;
    },
    [settings.proxyEnabled, info.proxyBase]
  );

  const prefetchImages = useCallback(
    (urls: string[]) => {
      if (!settings.proxyEnabled || !info.proxyBase) return;
      const clean = Array.from(new Set(urls.filter((u) => typeof u === 'string' && /^https?:\/\//i.test(u))));
      if (clean.length === 0) return;
      void bridge.prefetchImages(clean).catch(() => undefined);
    },
    [settings.proxyEnabled, info.proxyBase]
  );

  const value: AppContextValue = {
    ready,
    info,
    settings,
    sources,
    activeSource,
    updateSettings,
    setActiveSource,
    toggleSource,
    addCustomSource,
    removeCustomSource,
    favorites,
    isFavorite,
    toggleFavorite,
    removeFavorite,
    history,
    getHistory,
    recordHistory,
    flushHistory,
    removeHistory,
    clearHistory,
    addSearchHistory,
    clearSearchHistory,
    toasts,
    toast,
    proxyUrl,
    imageUrl,
    prefetchImages,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
