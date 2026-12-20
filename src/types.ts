export interface AppInfo {
  version: string;
  electron: string;
  chrome: string;
  node: string;
  platform: string;
  proxyBase: string;
  isDev: boolean;
}

export interface ApiRequestOptions {
  url: string;
  timeout?: number;
}

export interface ApiResponse {
  ok: boolean;
  status: number;
  body?: string;
  error?: string;
}

export interface StarscreenBridge {
  appInfo: () => Promise<AppInfo>;
  apiRequest: (options: ApiRequestOptions) => Promise<ApiResponse>;
  prefetchImages: (urls: string[]) => Promise<boolean>;
  store: {
    get: (key: string) => Promise<unknown>;
    set: (key: string, value: unknown) => Promise<boolean>;
  };
  window: {
    minimize: () => Promise<void>;
    toggleMaximize: () => Promise<boolean | void>;
    close: () => Promise<void>;
    isMaximized: () => Promise<boolean>;
    onMaximizeChange: (callback: (maximized: boolean) => void) => () => void;
  };
  openExternal: (url: string) => Promise<boolean>;
  openDataFolder: () => Promise<boolean>;
}

export interface SourceConfig {
  id: string;
  name: string;
  api: string;
  builtin: boolean;
  tag?: string;
  color: string;
  enabled: boolean;
}

export interface CustomSource {
  id: string;
  name: string;
  api: string;
}

export type SectionKey = 'movie' | 'series' | 'variety' | 'anime' | 'doc' | 'short';

export interface Episode {
  name: string;
  url: string;
}

export interface PlayLine {
  name: string;
  rawName: string;
  episodes: Episode[];
  playable: boolean;
}

export interface VideoItem {
  id: string;
  sourceId: string;
  name: string;
  pic: string;
  remarks: string;
  typeName: string;
  typeId: string;
  typeId1: string;
  year: string;
  area: string;
  lang: string;
  score: string;
  time: string;
  hits: number;
  actor: string;
  director: string;
  content: string;
  blurb: string;
  classText: string;
  playFrom: string;
  playUrl: string;
  lines: PlayLine[];
}

/** 播放器画面适配：铺满窗口 / 完整显示 / 按固定比例裁切后铺满 */
export type VideoFit = 'cover' | 'contain' | 'crop169' | 'crop43' | 'crop219';

export interface Settings {
  autoNext: boolean;
  rememberProgress: boolean;
  proxyEnabled: boolean;
  defaultVolume: number;
  playerBrightness: number;
  playerFit: VideoFit;
  /** 自动检测并裁掉片源自带的上下 / 左右黑边 */
  playerAutoCrop: boolean;
  activeSourceId: string;
  enabledSources: Record<string, boolean>;
  customSources: CustomSource[];
  searchHistory: string[];
  /** 过滤电影解说 / 影视解说 / 速看等二次剪辑版本，只保留原片 */
  filterExplainers: boolean;
}

export interface FavoriteItem {
  key: string;
  sourceId: string;
  vodId: string;
  name: string;
  pic: string;
  remarks: string;
  typeName: string;
  year: string;
  score: string;
  addedAt: number;
}

export interface HistoryItem {
  key: string;
  sourceId: string;
  vodId: string;
  vodName: string;
  pic: string;
  typeName: string;
  remarks: string;
  lineIndex: number;
  lineName: string;
  episodeIndex: number;
  episodeName: string;
  progress: number;
  duration: number;
  updatedAt: number;
  completed?: boolean;
}

export interface PlaybackSession {
  item: VideoItem;
  lineIndex: number;
  episodeIndex: number;
  startTime?: number;
}

export type Route =
  | { name: 'home' }
  | { name: 'category'; section: SectionKey }
  | { name: 'search'; query: string }
  | { name: 'detail'; sourceId: string; vodId: string; preview?: VideoItem }
  | { name: 'favorites' }
  | { name: 'history' }
  | { name: 'settings' };

export interface ClassItem {
  id: string;
  name: string;
}
