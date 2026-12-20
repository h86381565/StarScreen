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
  /** 该源中已知失效 / 空白的分类名：频道子分类映射时隐藏，避免点进全是 404 的分类 */
  skipCategories?: string[];
}

export interface CustomSource {
  id: string;
  name: string;
  api: string;
}

export type SectionKey = 'movie' | 'series' | 'variety' | 'anime' | 'ethics' | 'short';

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

/** 画面修复（画质增强）：锐化 + 对比度 + 色彩 + 降噪柔化 */
export interface PictureRepair {
  enabled: boolean;
  /** 细节锐化强度 0–100 */
  sharpen: number;
  /** 对比度百分比 80–140 */
  contrast: number;
  /** 饱和度百分比 70–150 */
  saturation: number;
  /** 降噪柔化强度 0–100（映射为 0–0.75px 轻微高斯模糊） */
  denoise: number;
}

/** IPTV 直播频道（4K 超高清 / 普通直播） */
export interface LiveChannel {
  id: string;
  name: string;
  group: string;
  /** 频道台标（可选） */
  logo?: string;
  /** 播放地址列表，第一个失败时自动尝试下一个备用地址 */
  urls: string[];
  /** 部分源站要求携带的 Referer */
  referer?: string;
  quality: '4K' | 'HD';
  /** 来源：内置精选 / 用户添加的 M3U 订阅 */
  origin: 'builtin' | 'subscription';
  subscriptionId?: string;
}

/** 用户添加的 M3U / M3U8 直播订阅 */
export interface LiveSubscription {
  id: string;
  name: string;
  url: string;
}

export interface Settings {
  autoNext: boolean;
  rememberProgress: boolean;
  proxyEnabled: boolean;
  defaultVolume: number;
  playerBrightness: number;
  playerFit: VideoFit;
  /** 自动检测并裁掉片源自带的上下 / 左右黑边 */
  playerAutoCrop: boolean;
  pictureRepair: PictureRepair;
  activeSourceId: string;
  enabledSources: Record<string, boolean>;
  customSources: CustomSource[];
  searchHistory: string[];
  /** 过滤电影解说 / 影视解说 / 速看等二次剪辑版本，只保留原片 */
  filterExplainers: boolean;
  /** 用户添加的 IPTV 直播订阅列表 */
  liveSubscriptions: LiveSubscription[];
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
  /** 自动换源时记录已经尝试过的数据源，避免在数据源之间来回跳转 */
  triedSources?: string[];
}

export type Route =
  | { name: 'home' }
  | { name: 'category'; section: SectionKey }
  | { name: 'search'; query: string }
  | { name: 'detail'; sourceId: string; vodId: string; preview?: VideoItem }
  | { name: 'live' }
  | { name: 'favorites' }
  | { name: 'history' }
  | { name: 'settings' };

export interface ClassItem {
  id: string;
  name: string;
}
