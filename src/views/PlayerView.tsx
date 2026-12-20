import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';
import Hls from 'hls.js';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ListVideo,
  Loader2,
  Maximize,
  Minimize2,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  Scaling,
  Search,
  ShieldCheck,
  SkipForward,
  Sun,
  Volume1,
  Volume2,
  VolumeX,
  WandSparkles,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { getDefaultLineIndex, isLikelyMediaUrl } from '../services/api';
import type { PictureRepair, PlaybackSession, VideoFit, VideoItem } from '../types';
import { clamp, formatTime } from '../utils/format';

interface PlayerViewProps {
  session: PlaybackSession;
  onClose: () => void;
  /** 片源失效时，按片名跳转到全局聚合搜索查找其他数据源的可用版本 */
  onSearchOther?: (query: string) => void;
  /** 片源 404 / 失效时自动在其他已启用数据源中查找同名可播版本 */
  onFallback?: (item: VideoItem, episodeIndex: number, triedSources: string[]) => Promise<PlaybackSession | null>;
  /** 自动换源成功后切换到新会话（由上层替换 playback 状态） */
  onSwitchSession?: (session: PlaybackSession) => void;
}

interface QualityOption {
  index: number;
  label: string;
}

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
/** 画面亮度可调范围（CSS brightness 倍数）与快捷档位 */
const BRIGHTNESS_MIN = 0.5;
const BRIGHTNESS_MAX = 2;
const BRIGHTNESS_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const BRIGHTNESS_SAVE_DELAY_MS = 260;

/** 画面适配方式 */
const FIT_OPTIONS: Array<{ value: VideoFit; label: string; hint: string }> = [
  { value: 'cover', label: '铺满窗口', hint: '填满整个窗口、不留黑边（会裁掉少量边缘）' },
  { value: 'contain', label: '完整显示', hint: '保留全部画面，窗口比例不符时会出现黑边' },
  { value: 'crop169', label: '裁切为 16:9', hint: '按 16:9 居中裁切后铺满窗口' },
  { value: 'crop43', label: '裁切为 4:3', hint: '按 4:3 居中裁切后铺满窗口' },
  { value: 'crop219', label: '裁切为 21:9', hint: '按 21:9 居中裁切后铺满窗口' },
];

interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const FULL_CROP: CropRect = { x: 0, y: 0, w: 1, h: 1 };

/** 画面修复预设：关闭 / 标准 / 超清 / 柔和（去噪） */
const REPAIR_PRESETS: Array<{
  key: string;
  label: string;
  enabled: boolean;
  values: Omit<PictureRepair, 'enabled'>;
}> = [
  { key: 'off', label: '关闭', enabled: false, values: { sharpen: 35, contrast: 104, saturation: 108, denoise: 15 } },
  { key: 'standard', label: '标准', enabled: true, values: { sharpen: 35, contrast: 104, saturation: 108, denoise: 15 } },
  { key: 'ultra', label: '超清', enabled: true, values: { sharpen: 65, contrast: 110, saturation: 116, denoise: 0 } },
  { key: 'soft', label: '柔和', enabled: true, values: { sharpen: 22, contrast: 102, saturation: 104, denoise: 50 } },
];

const REPAIR_SLIDERS: Array<{
  key: 'sharpen' | 'contrast' | 'saturation' | 'denoise';
  label: string;
  min: number;
  max: number;
  unit: string;
}> = [
  { key: 'sharpen', label: '细节锐化', min: 0, max: 100, unit: '%' },
  { key: 'contrast', label: '对比度', min: 80, max: 140, unit: '%' },
  { key: 'saturation', label: '色彩饱和度', min: 70, max: 150, unit: '%' },
  { key: 'denoise', label: '降噪柔化', min: 0, max: 100, unit: '%' },
];

/**
 * 采样当前视频帧，检测片源自带的黑边（上下 / 左右）。
 * 抽样到 160px 宽的小画布逐行逐列统计近黑像素，只有连续黑边占该维度 1.5% 以上、
 * 且保留画面不少于 55% 时才认为有效，避免把暗场景误判成黑边。
 */
function detectVideoBars(video: HTMLVideoElement): CropRect | null {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh || video.readyState < 2) return null;
  const W = 160;
  const H = Math.max(8, Math.round((vh / vw) * W));
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  try {
    ctx.drawImage(video, 0, 0, W, H);
  } catch {
    return null;
  }
  let data: Uint8ClampedArray;
  try {
    data = ctx.getImageData(0, 0, W, H).data;
  } catch {
    return null;
  }
  const rowBlack: boolean[] = new Array(H).fill(true);
  const colBlack: boolean[] = new Array(W).fill(true);
  const DARK = 22;
  for (let y = 0; y < H; y += 1) {
    let dark = 0;
    for (let x = 0; x < W; x += 1) {
      const i = (y * W + x) * 4;
      if (Math.max(data[i], data[i + 1], data[i + 2]) < DARK) dark += 1;
    }
    rowBlack[y] = dark >= W * 0.97;
  }
  for (let x = 0; x < W; x += 1) {
    let dark = 0;
    for (let y = 0; y < H; y += 1) {
      const i = (y * W + x) * 4;
      if (Math.max(data[i], data[i + 1], data[i + 2]) < DARK) dark += 1;
    }
    colBlack[x] = dark >= H * 0.97;
  }
  let top = 0;
  while (top < H && rowBlack[top]) top += 1;
  let bottom = 0;
  while (bottom < H - top && rowBlack[H - 1 - bottom]) bottom += 1;
  let left = 0;
  while (left < W && colBlack[left]) left += 1;
  let right = 0;
  while (right < W - left && colBlack[W - 1 - right]) right += 1;

  const minRow = Math.max(1, Math.round(H * 0.015));
  const minCol = Math.max(1, Math.round(W * 0.015));
  if (top < minRow) top = 0;
  if (bottom < minRow) bottom = 0;
  if (left < minCol) left = 0;
  if (right < minCol) right = 0;
  if (top === 0 && bottom === 0 && left === 0 && right === 0) return null;

  const cw = W - left - right;
  const ch = H - top - bottom;
  if (cw < W * 0.55 || ch < H * 0.55) return null;
  return { x: left / W, y: top / H, w: cw / W, h: ch / H };
}
/** 播放中短暂卡顿（< 600ms）不弹出“正在缓冲”，避免提示反复闪现 */
const SPINNER_DELAY_MS = 600;

function buildQualityOptions(rawLevels: Array<{ height?: number; bitrate?: number }>): QualityOption[] {
  const sorted = rawLevels
    .map((level, index) => ({
      index,
      height: Number(level.height) || 0,
      bitrate: Number(level.bitrate) || 0,
    }))
    .sort((a, b) => b.height - a.height || b.bitrate - a.bitrate);
  const seen = new Set<string>();
  const options: QualityOption[] = [];
  for (const level of sorted) {
    const label = level.height > 0 ? `${level.height}P` : `${Math.max(1, Math.round(level.bitrate / 1000))}K`;
    if (seen.has(label)) continue;
    seen.add(label);
    options.push({ index: level.index, label });
  }
  return options;
}

export function PlayerView({ session, onClose, onSearchOther, onFallback, onSwitchSession }: PlayerViewProps) {
  const { settings, updateSettings, recordHistory, flushHistory, toast, proxyUrl, info, sources } = useApp();
  const item = session.item;
  const initialLineIndex = item.lines[session.lineIndex] ? session.lineIndex : getDefaultLineIndex(item.lines);
  const initialEpisodeIndex = Math.min(
    Math.max(0, session.episodeIndex),
    Math.max(0, (item.lines[initialLineIndex]?.episodes.length || 1) - 1)
  );

  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const activeEpRef = useRef<HTMLButtonElement | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const hoverControlsRef = useRef(false);

  const [lineIndex, setLineIndex] = useState(initialLineIndex);
  const [episodeIndex, setEpisodeIndex] = useState(initialEpisodeIndex);
  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState(true);
  const [spinner, setSpinner] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [volume, setVolume] = useState(clamp(settings.defaultVolume, 0, 1));
  const [muted, setMuted] = useState(false);
  const [brightness, setBrightness] = useState(clamp(settings.playerBrightness ?? 1, BRIGHTNESS_MIN, BRIGHTNESS_MAX));
  const [stageSize, setStageSize] = useState({ w: 0, h: 0 });
  const [videoSize, setVideoSize] = useState({ w: 0, h: 0 });
  const [bars, setBars] = useState<CropRect>(FULL_CROP);
  const [repair, setRepair] = useState<PictureRepair>(() => ({ ...settings.pictureRepair }));
  const [speed, setSpeed] = useState(1);
  const [levels, setLevels] = useState<QualityOption[]>([]);
  const [manualLevel, setManualLevel] = useState(-1);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [menu, setMenu] = useState<'speed' | 'quality' | 'brightness' | 'fit' | 'repair' | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [pipActive, setPipActive] = useState(false);
  const [dragRatio, setDragRatio] = useState<number | null>(null);
  const [hoverRatio, setHoverRatio] = useState<number | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [fallbackState, setFallbackState] = useState<'idle' | 'searching' | 'none'>('idle');
  const fallbackTriedRef = useRef(false);
  const aliveRef = useRef(true);

  const pendingSeekRef = useRef(session.startTime && session.startTime > 5 ? session.startTime : 0);
  const completedRef = useRef(false);
  const lastSaveRef = useRef(0);
  const progressRef = useRef({ currentTime: 0, duration: 0, lineIndex: initialLineIndex, episodeIndex: initialEpisodeIndex });
  progressRef.current.lineIndex = lineIndex;
  progressRef.current.episodeIndex = episodeIndex;

  const speedRef = useRef(speed);
  const brightnessRef = useRef(brightness);
  const brightnessSaveRef = useRef<number | null>(null);
  const repairRef = useRef(repair);
  repairRef.current = repair;
  const repairSaveRef = useRef<number | null>(null);
  const barProbeTokenRef = useRef(0);
  const barProbedRef = useRef(false);
  const updateSettingsRef = useRef(updateSettings);
  updateSettingsRef.current = updateSettings;
  const volumeRef = useRef(volume);
  const mutedRef = useRef(muted);
  speedRef.current = speed;
  brightnessRef.current = brightness;
  volumeRef.current = volume;
  mutedRef.current = muted;
  const menuRef = useRef(menu);
  menuRef.current = menu;
  const drawerOpenRef = useRef(drawerOpen);
  drawerOpenRef.current = drawerOpen;

  const line = item.lines[lineIndex] || item.lines[0];
  const episode = line?.episodes[episodeIndex] || line?.episodes[0];
  const source = useMemo(() => sources.find((s) => s.id === item.sourceId), [sources, item.sourceId]);
  const sourceColor = source?.color || '#ff7a45';
  const hasNext = Boolean(line && episodeIndex < line.episodes.length - 1);
  const altLineIndex = useMemo(
    () => item.lines.findIndex((l, i) => l.playable && i !== lineIndex),
    [item.lines, lineIndex]
  );

  const persistProgress = useCallback(
    (opts?: { lineIndex?: number; episodeIndex?: number; completed?: boolean }) => {
      if (!settings.rememberProgress) return;
      const li = opts?.lineIndex ?? progressRef.current.lineIndex;
      const ei = opts?.episodeIndex ?? progressRef.current.episodeIndex;
      const targetLine = item.lines[li];
      const targetEpisode = targetLine?.episodes[ei];
      if (!targetLine || !targetEpisode) return;
      const t = progressRef.current.currentTime;
      const d = progressRef.current.duration;
      if (!Number.isFinite(t) || t < 0) return;
      if (t < 1 && !opts?.completed) return;
      recordHistory({
        sourceId: item.sourceId,
        vodId: item.id,
        vodName: item.name,
        pic: item.pic,
        typeName: item.typeName,
        remarks: item.remarks,
        lineIndex: li,
        lineName: targetLine.name,
        episodeIndex: ei,
        episodeName: targetEpisode.name,
        progress: t,
        duration: Number.isFinite(d) ? d : 0,
        completed: opts?.completed ?? completedRef.current,
      });
    },
    [item, settings.rememberProgress, recordHistory]
  );

  const persistProgressRef = useRef(persistProgress);
  persistProgressRef.current = persistProgress;
  const flushHistoryRef = useRef(flushHistory);
  flushHistoryRef.current = flushHistory;
  const toastRef = useRef(toast);
  toastRef.current = toast;

  const destroyHls = useCallback(() => {
    if (hlsRef.current) {
      try {
        hlsRef.current.destroy();
      } catch {
        // ignore destroy errors
      }
      hlsRef.current = null;
    }
  }, []);

  /* 缓冲提示防抖：起播/切集/出错立即显示或隐藏；播放中的瞬时卡顿延迟显示 */
  const spinnerTimerRef = useRef<number | null>(null);
  const clearSpinnerTimer = useCallback(() => {
    if (spinnerTimerRef.current !== null) {
      window.clearTimeout(spinnerTimerRef.current);
      spinnerTimerRef.current = null;
    }
  }, []);
  const showSpinnerNow = useCallback(() => {
    clearSpinnerTimer();
    setSpinner(true);
  }, [clearSpinnerTimer]);
  const hideSpinner = useCallback(() => {
    clearSpinnerTimer();
    setSpinner(false);
  }, [clearSpinnerTimer]);
  const scheduleSpinner = useCallback(() => {
    if (spinnerTimerRef.current !== null) return;
    spinnerTimerRef.current = window.setTimeout(() => {
      spinnerTimerRef.current = null;
      setSpinner(true);
    }, SPINNER_DELAY_MS);
  }, []);

  const pokeControls = useCallback(() => {
    setControlsVisible(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => {
      if (drawerOpenRef.current || menuRef.current || hoverControlsRef.current) return;
      const video = videoRef.current;
      if (video && !video.paused) setControlsVisible(false);
    }, 3000);
  }, []);

  /* ---------------- 画面亮度：即时生效，松手后延迟写入设置 ---------------- */
  const applyBrightness = useCallback((value: number, opts?: { silent?: boolean }) => {
    const next = Math.round(clamp(value, BRIGHTNESS_MIN, BRIGHTNESS_MAX) * 100) / 100;
    brightnessRef.current = next;
    setBrightness(next);
    if (brightnessSaveRef.current !== null) window.clearTimeout(brightnessSaveRef.current);
    brightnessSaveRef.current = window.setTimeout(() => {
      brightnessSaveRef.current = null;
      updateSettingsRef.current({ playerBrightness: brightnessRef.current });
    }, BRIGHTNESS_SAVE_DELAY_MS);
    if (!opts?.silent) toastRef.current(`画面亮度 ${Math.round(next * 100)}%`, 'info');
  }, []);

  /* ---------------- 画面修复：锐化 / 对比度 / 色彩 / 降噪，松手后延迟写入设置 ---------------- */
  const applyRepair = useCallback((patch: Partial<PictureRepair>) => {
    const next: PictureRepair = { ...repairRef.current, ...patch };
    repairRef.current = next;
    setRepair(next);
    if (repairSaveRef.current !== null) window.clearTimeout(repairSaveRef.current);
    repairSaveRef.current = window.setTimeout(() => {
      repairSaveRef.current = null;
      updateSettingsRef.current({ pictureRepair: repairRef.current });
    }, BRIGHTNESS_SAVE_DELAY_MS);
  }, []);

  /** 画面适配：舞台尺寸、视频原生尺寸、片源黑边检测 ---------------- */
  const syncVideoSize = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (w > 0 && h > 0) {
      setVideoSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    }
  }, []);

  /** 起播后延迟采样一帧，检测片源自带黑边；每个片源只成功检测一次 */
  const probeBars = useCallback(() => {
    if (barProbedRef.current) return;
    const token = ++barProbeTokenRef.current;
    window.setTimeout(() => {
      if (token !== barProbeTokenRef.current) return;
      const video = videoRef.current;
      if (!video || video.readyState < 2 || !video.videoWidth) return;
      const detected = detectVideoBars(video);
      if (token !== barProbeTokenRef.current) return;
      if (detected) {
        barProbedRef.current = true;
        setBars(detected);
      }
    }, 420);
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      setStageSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /**
   * 按舞台尺寸与视频原生尺寸计算 <video> 的实际位置 / 大小：
   * 先取有效画面区域（去除片源黑边与按比例裁切），再按铺满 / 完整显示缩放，
   * 使画面精确居中，避免浏览器默认 contain 在比例不符时留下黑边。
   */
  const layout = useMemo(() => {
    const { w: sw, h: sh } = stageSize;
    const { w: vw, h: vh } = videoSize;
    if (!sw || !sh || !vw || !vh) return null;
    const fit = settings.playerFit;
    const base = settings.playerAutoCrop && bars !== FULL_CROP ? bars : FULL_CROP;
    let cx = base.x * vw;
    let cy = base.y * vh;
    let cw = base.w * vw;
    let ch = base.h * vh;
    const fixedRatio = fit === 'crop169' ? 16 / 9 : fit === 'crop43' ? 4 / 3 : fit === 'crop219' ? 21 / 9 : 0;
    if (fixedRatio > 0) {
      if (cw / ch > fixedRatio) {
        const nw = ch * fixedRatio;
        cx += (cw - nw) / 2;
        cw = nw;
      } else {
        const nh = cw / fixedRatio;
        cy += (ch - nh) / 2;
        ch = nh;
      }
    }
    const contain = fit === 'contain';
    const scale = contain ? Math.min(sw / cw, sh / ch) : Math.max(sw / cw, sh / ch);
    return {
      width: vw * scale,
      height: vh * scale,
      left: sw / 2 - (cx + cw / 2) * scale,
      top: sh / 2 - (cy + ch / 2) * scale,
    };
  }, [stageSize, videoSize, bars, settings.playerFit, settings.playerAutoCrop]);

  /* ---------------- 播放核心：根据线路 / 剧集 / 重试创建 HLS 或直连视频 ---------------- */
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    destroyHls();
    barProbeTokenRef.current += 1;
    barProbedRef.current = false;
    setBars(FULL_CROP);
    setVideoSize({ w: 0, h: 0 });
    setError(null);
    setWaiting(true);
    showSpinnerNow();
    setPlaying(false);
    setLevels([]);
    setManualLevel(-1);
    setBufferedEnd(0);

    const currentLine = item.lines[lineIndex];
    const currentEpisode = currentLine?.episodes[episodeIndex];
    if (!currentLine || !currentEpisode) {
      setError('未找到可播放的剧集，请返回重新选择');
      setWaiting(false);
      hideSpinner();
      return;
    }
    if (!currentLine.playable || !isLikelyMediaUrl(currentEpisode.url)) {
      setError('该线路为网页分享地址，暂不支持直接播放，请切换其他直连线路');
      setWaiting(false);
      hideSpinner();
      return;
    }

    const resumeAt = pendingSeekRef.current;
    pendingSeekRef.current = 0;
    lastSaveRef.current = 0;
    const rawUrl = currentEpisode.url;
    const proxiedUrl = proxyUrl(rawUrl, '');
    const isDirectFile = /\.(mp4|webm|mkv|mov|flv)(\?|#|$)/i.test(rawUrl) && !/m3u8/i.test(rawUrl);

    const onMeta = () => {
      const dur = Number.isFinite(video.duration) ? video.duration : 0;
      progressRef.current.duration = dur;
      setDuration(dur);
      setWaiting(false);
      video.playbackRate = speedRef.current;
      video.volume = volumeRef.current;
      video.muted = mutedRef.current;
      if (resumeAt > 5) {
        const target = dur > 0 ? Math.min(resumeAt, Math.max(0, dur - 8)) : resumeAt;
        try {
          video.currentTime = target;
        } catch {
          // ignore seek failure
        }
        progressRef.current.currentTime = target;
        setCurrentTime(target);
        if (resumeAt > 10) toastRef.current(`已从 ${formatTime(resumeAt)} 继续播放`, 'info');
      } else {
        progressRef.current.currentTime = video.currentTime || 0;
        setCurrentTime(video.currentTime || 0);
      }
      setVideoSize({ w: video.videoWidth, h: video.videoHeight });
      probeBars();
      void video.play().catch(() => undefined);
    };

    video.addEventListener('loadedmetadata', onMeta);

    if (isDirectFile) {
      video.src = proxiedUrl;
      video.load();
    } else if (Hls.isSupported()) {
      let networkRetries = 0;
      let mediaRetries = 0;
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        // 慢速 / 波动网络下的缓冲与 ABR 调优：提前多缓冲几个分片，降档更果断、升档更保守
        maxBufferLength: 90,
        maxMaxBufferLength: 240,
        maxBufferSize: 200 * 1024 * 1024,
        maxBufferHole: 0.5,
        backBufferLength: 30,
        startFragPrefetch: true,
        maxStarvationDelay: 6,
        maxLoadingDelay: 6,
        abrBandWidthUpFactor: 0.5,
        fragLoadingTimeOut: 45_000,
        fragLoadingMaxRetry: 8,
        fragLoadingRetryDelay: 500,
        manifestLoadingTimeOut: 15_000,
        manifestLoadingMaxRetry: 3,
        levelLoadingTimeOut: 15_000,
      });
      hlsRef.current = hls;
      hls.on(Hls.Events.MANIFEST_PARSED, (_event, data) => {
        setLevels(buildQualityOptions(data.levels));
      });
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal) return;
        const details = String(data.details || '');
        const manifestFailed = /manifest|level/i.test(details);
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRetries < 2) {
          mediaRetries += 1;
          hls.recoverMediaError();
          return;
        }
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          if (manifestFailed) {
            // 播放列表本身拉不到（常见于源站已删除片源返回 404）：重新拉一次，仍失败则明确报错，
            // 避免 startLoad 在 manifest 未就绪时无效重试、界面一直停在「正在缓冲…」
            if (networkRetries < 1) {
              networkRetries += 1;
              hls.loadSource(proxiedUrl);
              return;
            }
          } else if (networkRetries < 2) {
            networkRetries += 1;
            hls.startLoad();
            return;
          }
        }
        let message = '视频流加载失败，请重试或切换线路';
        if (manifestFailed) message = '片源地址已失效或无法访问（源站可能已删除该片），可点击下方「搜索其他资源」查找其他数据源的同名影片';
        else if (data.type === Hls.ErrorTypes.NETWORK_ERROR) message = '网络异常，视频流加载失败，请重试或切换线路';
        else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) message = '视频解码失败，请切换清晰度或线路后重试';
        setError(message);
        setWaiting(false);
        setPlaying(false);
        hideSpinner();
        // 片源本身失效（m3u8 404 等）时，自动到其他已启用数据源找同名可播版本
        if (manifestFailed && onFallback && onSwitchSession && !fallbackTriedRef.current) {
          fallbackTriedRef.current = true;
          setFallbackState('searching');
          onFallback(item, episodeIndex, session.triedSources || [])
            .then((next) => {
              if (!aliveRef.current) return;
              if (!next) {
                setFallbackState('none');
                return;
              }
              onSwitchSession(next);
            })
            .catch(() => {
              if (aliveRef.current) setFallbackState('none');
            });
        }
      });
      hls.on(Hls.Events.MEDIA_ATTACHED, () => {
        hls.loadSource(proxiedUrl);
      });
      hls.attachMedia(video);
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = proxiedUrl;
      video.load();
    } else {
      setError('当前系统环境不支持 HLS 播放');
      setWaiting(false);
      hideSpinner();
    }

    return () => {
      video.removeEventListener('loadedmetadata', onMeta);
      destroyHls();
      try {
        video.pause();
      } catch {
        // ignore
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lineIndex, episodeIndex, retryKey, proxyUrl]);

  /* ---------------- 离开播放器时保存进度 ---------------- */
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      persistProgressRef.current?.();
      flushHistoryRef.current?.();
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
      if (spinnerTimerRef.current !== null) {
        window.clearTimeout(spinnerTimerRef.current);
        spinnerTimerRef.current = null;
      }
      if (brightnessSaveRef.current !== null) {
        window.clearTimeout(brightnessSaveRef.current);
        brightnessSaveRef.current = null;
        updateSettingsRef.current({ playerBrightness: brightnessRef.current });
      }
      if (repairSaveRef.current !== null) {
        window.clearTimeout(repairSaveRef.current);
        repairSaveRef.current = null;
        updateSettingsRef.current({ pictureRepair: repairRef.current });
      }
      if (hlsRef.current) {
        try {
          hlsRef.current.destroy();
        } catch {
          // ignore
        }
        hlsRef.current = null;
      }
    };
  }, []);

  /* ---------------- 控制条自动隐藏 ---------------- */
  useEffect(() => {
    if (!playing || drawerOpen || menu) {
      setControlsVisible(true);
      if (hideTimerRef.current) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
      return;
    }
    pokeControls();
  }, [playing, drawerOpen, menu, pokeControls]);

  /* ---------------- 音量 / 静音 / 倍速同步 ---------------- */
  useEffect(() => {
    const video = videoRef.current;
    if (video) video.volume = clamp(volume, 0, 1);
  }, [volume]);

  useEffect(() => {
    const video = videoRef.current;
    if (video) video.muted = muted;
  }, [muted]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    try {
      video.playbackRate = speed;
    } catch {
      // ignore unsupported rate
    }
  }, [speed]);

  /* ---------------- 全屏 / 画中画状态 ---------------- */
  useEffect(() => {
    const onFullscreen = () => setIsFullscreen(Boolean(document.fullscreenElement));
    const onEnterPip = () => setPipActive(true);
    const onLeavePip = () => setPipActive(false);
    document.addEventListener('fullscreenchange', onFullscreen);
    const video = videoRef.current;
    video?.addEventListener('enterpictureinpicture', onEnterPip);
    video?.addEventListener('leavepictureinpicture', onLeavePip);
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreen);
      video?.removeEventListener('enterpictureinpicture', onEnterPip);
      video?.removeEventListener('leavepictureinpicture', onLeavePip);
    };
  }, []);

  /* ---------------- 弹出菜单点击外部关闭 ---------------- */
  useEffect(() => {
    if (!menu) return;
    const handler = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest('.pc-menu-wrap')) setMenu(null);
    };
    window.addEventListener('pointerdown', handler, true);
    return () => window.removeEventListener('pointerdown', handler, true);
  }, [menu]);

  /* ---------------- 选集抽屉自动滚动到当前集 ---------------- */
  useEffect(() => {
    if (!drawerOpen) return;
    const timer = window.setTimeout(() => {
      activeEpRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [drawerOpen, lineIndex, episodeIndex]);

  /* ---------------- 播放控制函数 ---------------- */
  function togglePlay() {
    const video = videoRef.current;
    if (!video) return;
    pokeControls();
    if (error) {
      reloadStream();
      return;
    }
    if (video.paused) {
      void video.play().catch(() => setError('播放被中断，请点击重试'));
    } else {
      video.pause();
    }
  }

  function seekTo(target: number) {
    const video = videoRef.current;
    if (!video) return;
    const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : duration;
    const max = dur > 0 ? dur : Math.max(0, target);
    const next = clamp(target, 0, max);
    if (!Number.isFinite(next)) return;
    try {
      video.currentTime = next;
    } catch {
      return;
    }
    progressRef.current.currentTime = next;
    setCurrentTime(next);
  }

  function seekBy(delta: number) {
    const video = videoRef.current;
    if (!video) return;
    const base = Number.isFinite(video.currentTime) ? video.currentTime : currentTime;
    seekTo(base + delta);
    pokeControls();
  }

  function changeVolume(value: number) {
    const next = clamp(value, 0, 1);
    setVolume(next);
    const video = videoRef.current;
    if (video) video.volume = next;
    if (next > 0) {
      setMuted(false);
      if (video) video.muted = false;
    } else {
      setMuted(true);
      if (video) video.muted = true;
    }
  }

  function toggleMute() {
    const video = videoRef.current;
    if (!video) return;
    if (muted || volume === 0) {
      const restored = volume === 0 ? 0.6 : volume;
      setVolume(restored);
      setMuted(false);
      video.volume = restored;
      video.muted = false;
    } else {
      setMuted(true);
      video.muted = true;
    }
  }

  async function togglePiP() {
    const video = videoRef.current;
    if (!video) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (document.pictureInPictureEnabled) {
        await video.requestPictureInPicture();
      } else {
        toast('当前环境不支持画中画', 'warning');
      }
    } catch {
      toast('画中画启动失败，请先开始播放', 'warning');
    }
  }

  function toggleFullscreen() {
    const el = containerRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    } else {
      void el.requestFullscreen().catch(() => toast('无法进入全屏模式', 'warning'));
    }
  }

  function reloadStream() {
    const video = videoRef.current;
    const cur = video && Number.isFinite(video.currentTime) ? video.currentTime : progressRef.current.currentTime;
    const dur = Number.isFinite(progressRef.current.duration) ? progressRef.current.duration : 0;
    pendingSeekRef.current = cur > 5 && (dur <= 0 || cur < dur - 3) ? cur : 0;
    completedRef.current = false;
    lastSaveRef.current = 0;
    setError(null);
    setWaiting(true);
    showSpinnerNow();
    setRetryKey((k) => k + 1);
    pokeControls();
  }

  function switchEpisode(index: number, skipSaveCurrent = false) {
    const currentLine = item.lines[lineIndex];
    if (!currentLine || index < 0 || index >= currentLine.episodes.length) return;
    if (index === episodeIndex) return;
    const video = videoRef.current;
    if (video && Number.isFinite(video.currentTime)) {
      progressRef.current.currentTime = video.currentTime;
      progressRef.current.duration = Number.isFinite(video.duration) ? video.duration : 0;
    }
    if (!skipSaveCurrent) {
      if (!completedRef.current) persistProgress();
      flushHistory();
    }
    pendingSeekRef.current = 0;
    completedRef.current = false;
    lastSaveRef.current = 0;
    progressRef.current.currentTime = 0;
    progressRef.current.duration = 0;
    setCurrentTime(0);
    setDuration(0);
    setBufferedEnd(0);
    setError(null);
    setWaiting(true);
    showSpinnerNow();
    setDrawerOpen(false);
    setMenu(null);
    setEpisodeIndex(index);
    pokeControls();
  }

  function playNext() {
    if (!hasNext) {
      toast('已经是最后一集啦', 'info');
      return;
    }
    switchEpisode(episodeIndex + 1);
  }

  function handleSelectEpisode(index: number) {
    const currentLine = item.lines[lineIndex];
    if (!currentLine || !currentLine.playable) {
      toast('该线路暂不支持直接播放，请选择带「直连」标记的线路', 'warning');
      return;
    }
    if (index === episodeIndex) {
      setDrawerOpen(false);
      const video = videoRef.current;
      if (error) reloadStream();
      else if (video && video.paused) void video.play().catch(() => undefined);
      return;
    }
    switchEpisode(index);
  }

  function selectLine(index: number) {
    const target = item.lines[index];
    if (!target) return;
    if (index === lineIndex) return;
    if (!target.playable) {
      toast('该线路暂不支持直接播放，请选择带「直连」标记的线路', 'warning');
      return;
    }
    const video = videoRef.current;
    const cur = video && Number.isFinite(video.currentTime) ? video.currentTime : progressRef.current.currentTime;
    persistProgress();
    flushHistory();
    pendingSeekRef.current = cur > 5 ? cur : 0;
    completedRef.current = false;
    lastSaveRef.current = 0;
    progressRef.current.currentTime = pendingSeekRef.current;
    progressRef.current.duration = video && Number.isFinite(video.duration) ? video.duration : 0;
    setCurrentTime(pendingSeekRef.current);
    setError(null);
    setWaiting(true);
    showSpinnerNow();
    const nextEpisode = Math.min(episodeIndex, Math.max(0, target.episodes.length - 1));
    if (nextEpisode !== episodeIndex) setEpisodeIndex(nextEpisode);
    setLineIndex(index);
    pokeControls();
  }

  function switchToAltLine() {
    if (altLineIndex >= 0) {
      selectLine(altLineIndex);
      return;
    }
    reloadStream();
  }

  function applyLevel(index: number) {
    setManualLevel(index);
    const hls = hlsRef.current;
    if (hls) hls.currentLevel = index;
    setMenu(null);
  }

  function handleClose() {
    const video = videoRef.current;
    if (video && Number.isFinite(video.currentTime)) {
      progressRef.current.currentTime = video.currentTime;
      progressRef.current.duration = Number.isFinite(video.duration) ? video.duration : progressRef.current.duration;
    }
    if (completedRef.current) persistProgress({ completed: true });
    else persistProgress();
    flushHistory();
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    onClose();
  }

  /* ---------------- 视频事件 ---------------- */
  function handleTimeUpdate() {
    const video = videoRef.current;
    if (!video) return;
    const t = video.currentTime;
    const dur = Number.isFinite(video.duration) ? video.duration : duration;
    progressRef.current.currentTime = t;
    progressRef.current.duration = dur;
    setCurrentTime(t);
    if (Math.abs(t - lastSaveRef.current) >= 5) {
      lastSaveRef.current = t;
      persistProgress();
    }
  }

  function handleLoadedMetadata() {
    const video = videoRef.current;
    if (!video) return;
    const dur = Number.isFinite(video.duration) ? video.duration : 0;
    progressRef.current.duration = dur;
    setDuration(dur);
    if (video.videoWidth > 0 && video.videoHeight > 0) {
      setVideoSize({ w: video.videoWidth, h: video.videoHeight });
    }
    probeBars();
  }

  function handleProgress() {
    const video = videoRef.current;
    if (!video || video.buffered.length === 0) return;
    try {
      setBufferedEnd(video.buffered.end(video.buffered.length - 1));
    } catch {
      // ignore buffered errors
    }
  }

  function handlePlay() {
    setPlaying(true);
    completedRef.current = false;
    pokeControls();
  }

  function handlePause() {
    const video = videoRef.current;
    if (!video) return;
    setPlaying(false);
    setControlsVisible(true);
    progressRef.current.currentTime = video.currentTime;
    progressRef.current.duration = Number.isFinite(video.duration) ? video.duration : progressRef.current.duration;
    if (!completedRef.current) persistProgress();
    flushHistory();
  }

  function handleEnded() {
    const video = videoRef.current;
    if (video) {
      progressRef.current.currentTime = Number.isFinite(video.duration) ? video.duration : progressRef.current.currentTime;
      progressRef.current.duration = Number.isFinite(video.duration) ? video.duration : progressRef.current.duration;
    }
    completedRef.current = true;
    setPlaying(false);
    setControlsVisible(true);
    persistProgress({ completed: true });
    flushHistory();
    const currentLine = item.lines[lineIndex];
    if (settings.autoNext && currentLine && episodeIndex < currentLine.episodes.length - 1) {
      toast(`即将播放：${currentLine.episodes[episodeIndex + 1].name}`, 'info');
      switchEpisode(episodeIndex + 1, true);
    } else if (currentLine && episodeIndex >= currentLine.episodes.length - 1) {
      toast('已经是最后一集啦', 'info');
    }
  }

  function handleVideoError() {
    const video = videoRef.current;
    if (!video || hlsRef.current) return;
    if (video.error && video.error.code === 1) return;
    if (!video.getAttribute('src')) return;
    setError('视频加载失败，可能是资源失效或网络不稳定，请重试或切换线路');
    setWaiting(false);
    setPlaying(false);
    hideSpinner();
  }

  /* ---------------- 进度条拖拽 ---------------- */
  function ratioFromClientX(clientX: number): number {
    const el = barRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    return clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1);
  }

  function handleBarDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (!(duration > 0)) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const ratio = ratioFromClientX(event.clientX);
    setDragRatio(ratio);
    setHoverRatio(ratio);
  }

  function handleBarMove(event: ReactPointerEvent<HTMLDivElement>) {
    const ratio = ratioFromClientX(event.clientX);
    setHoverRatio(ratio);
    if (dragRatio !== null) setDragRatio(ratio);
  }

  function handleBarUp(event: ReactPointerEvent<HTMLDivElement>) {
    if (dragRatio === null) return;
    const ratio = ratioFromClientX(event.clientX);
    setDragRatio(null);
    setHoverRatio(ratio);
    if (duration > 0) seekTo(ratio * duration);
  }

  function handleBarCancel() {
    setDragRatio(null);
    setHoverRatio(null);
  }

  /* ---------------- 键盘快捷键 ---------------- */
  const keyHandlerRef = useRef<(event: KeyboardEvent) => void>(() => undefined);
  keyHandlerRef.current = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement | null;
    if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const key = event.key;
    const lower = key.toLowerCase();

    if (key === ' ' || lower === 'k') {
      event.preventDefault();
      togglePlay();
    } else if (key === 'ArrowRight') {
      event.preventDefault();
      seekBy(10);
    } else if (key === 'ArrowLeft') {
      event.preventDefault();
      seekBy(-10);
    } else if (key === 'ArrowUp') {
      event.preventDefault();
      changeVolume(volume + 0.05);
      pokeControls();
    } else if (key === 'ArrowDown') {
      event.preventDefault();
      changeVolume(volume - 0.05);
      pokeControls();
    } else if (lower === 'm') {
      event.preventDefault();
      toggleMute();
    } else if (lower === 'f') {
      event.preventDefault();
      toggleFullscreen();
    } else if (lower === 'n') {
      event.preventDefault();
      playNext();
    } else if (lower === 'p') {
      event.preventDefault();
      void togglePiP();
    } else if (key === '[') {
      event.preventDefault();
      applyBrightness(brightnessRef.current - 0.1);
      pokeControls();
    } else if (key === ']') {
      event.preventDefault();
      applyBrightness(brightnessRef.current + 0.1);
      pokeControls();
    } else if (key === '\\') {
      event.preventDefault();
      applyBrightness(1);
      pokeControls();
    } else if (key === 'Escape') {
      event.preventDefault();
      if (menu) setMenu(null);
      else if (drawerOpen) setDrawerOpen(false);
      else if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
      else handleClose();
    }
  };

  useEffect(() => {
    const handler = (event: KeyboardEvent) => keyHandlerRef.current(event);
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  /* ---------------- 鼠标进入控制区时暂停自动隐藏 ---------------- */
  function handleControlsEnter() {
    hoverControlsRef.current = true;
    setControlsVisible(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
  }

  function handleControlsLeave() {
    hoverControlsRef.current = false;
    pokeControls();
  }

  /* ---------------- 渲染数据 ---------------- */
  const playedRatio = duration > 0 ? clamp((currentTime - 0) / duration, 0, 1) : 0;
  const displayRatio = dragRatio !== null ? dragRatio : playedRatio;
  const bufferedPct = duration > 0 ? clamp((bufferedEnd / duration) * 100, 0, 100) : 0;
  const playedPct = clamp(displayRatio * 100, 0, 100);
  const displayTime = dragRatio !== null && duration > 0 ? dragRatio * duration : currentTime;
  const currentQualityLabel =
    manualLevel === -1 ? '自动' : levels.find((l) => l.index === manualLevel)?.label || '自动';
  const isHiddenControls = !controlsVisible;
  const currentFitLabel = FIT_OPTIONS.find((o) => o.value === settings.playerFit)?.label || '铺满窗口';

  /* 画面修复：锐化用 SVG feConvolveMatrix（3×3 均值保持的锐化核），其余走 CSS filter */
  const sharpenKernel = useMemo(() => {
    if (!repair.enabled || repair.sharpen <= 0) return '0 0 0 0 1 0 0 0 0';
    const a = (repair.sharpen / 100) * 0.55;
    const c = 1 + 4 * a;
    const f = (n: number) => n.toFixed(3);
    return `0 ${f(-a)} 0 ${f(-a)} ${f(c)} ${f(-a)} 0 ${f(-a)} 0`;
  }, [repair.enabled, repair.sharpen]);

  const repairFilter = useMemo(() => {
    const parts: string[] = [];
    if (brightness !== 1) parts.push(`brightness(${brightness})`);
    if (repair.enabled) {
      if (repair.denoise > 0) parts.push(`blur(${((repair.denoise / 100) * 0.75).toFixed(2)}px)`);
      if (repair.sharpen > 0) parts.push('url(#ss-repair-sharpen)');
      if (repair.contrast !== 100) parts.push(`contrast(${(repair.contrast / 100).toFixed(2)})`);
      if (repair.saturation !== 100) parts.push(`saturate(${(repair.saturation / 100).toFixed(2)})`);
    }
    return parts.length > 0 ? parts.join(' ') : undefined;
  }, [brightness, repair.enabled, repair.denoise, repair.sharpen, repair.contrast, repair.saturation]);

  const videoStyle: CSSProperties = {};
  if (layout) {
    videoStyle.width = `${layout.width}px`;
    videoStyle.height = `${layout.height}px`;
    videoStyle.left = `${layout.left}px`;
    videoStyle.top = `${layout.top}px`;
    videoStyle.right = 'auto';
    videoStyle.bottom = 'auto';
    videoStyle.objectFit = 'fill';
    videoStyle.maxWidth = 'none';
    videoStyle.maxHeight = 'none';
  }
  if (repairFilter) videoStyle.filter = repairFilter;

  const activeRepairPreset = !repair.enabled
    ? 'off'
    : REPAIR_PRESETS.find(
        (p) =>
          p.enabled &&
          p.values.sharpen === repair.sharpen &&
          p.values.contrast === repair.contrast &&
          p.values.saturation === repair.saturation &&
          p.values.denoise === repair.denoise
      )?.key || 'custom';
  const activeRepairLabel =
    activeRepairPreset === 'custom'
      ? '自定义'
      : REPAIR_PRESETS.find((p) => p.key === activeRepairPreset)?.label || '关闭';

  return (
    <div
      ref={containerRef}
      className={`player-overlay ${isHiddenControls ? 'controls-hidden' : ''} ${isFullscreen ? 'is-fullscreen' : ''}`}
      onMouseMove={pokeControls}
      onPointerDown={pokeControls}
    >
      <svg className="repair-filter-defs" width="0" height="0" aria-hidden="true" focusable="false">
        <defs>
          <filter id="ss-repair-sharpen" x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
            <feConvolveMatrix order="3" preserveAlpha="true" edgeMode="duplicate" kernelMatrix={sharpenKernel} />
          </filter>
        </defs>
      </svg>

      <video
        ref={videoRef}
        className="player-video"
        style={videoStyle}
        playsInline
        onClick={togglePlay}
        onDoubleClick={toggleFullscreen}
        onTimeUpdate={handleTimeUpdate}
        onLoadedMetadata={handleLoadedMetadata}
        onDurationChange={handleLoadedMetadata}
        onProgress={handleProgress}
        onPlay={handlePlay}
        onPause={handlePause}
        onPlaying={() => {
          setWaiting(false);
          setError(null);
          setPlaying(true);
          hideSpinner();
          syncVideoSize();
          probeBars();
        }}
        onWaiting={() => {
          if (error) return;
          setWaiting(true);
          scheduleSpinner();
        }}
        onCanPlay={() => {
          setWaiting(false);
          hideSpinner();
        }}
        onSeeking={() => {
          setWaiting(true);
          scheduleSpinner();
        }}
        onSeeked={() => {
          setWaiting(false);
          hideSpinner();
        }}
        onEnded={handleEnded}
        onError={handleVideoError}
      />

      {spinner && !error ? (
        <div className="player-spinner">
          <Loader2 size={38} className="spin" />
          <span>正在缓冲…</span>
        </div>
      ) : null}

      {!playing && !waiting && !error ? (
        <button type="button" className="player-bigplay" onClick={togglePlay} aria-label="播放">
          <Play size={34} fill="currentColor" strokeWidth={0} />
        </button>
      ) : null}

      {error ? (
        <div className="player-error" onClick={(event) => event.stopPropagation()}>
          <div className="player-error-icon">
            <AlertTriangle size={26} />
          </div>
          <h3>无法播放此视频</h3>
          <p>{error}</p>
          {fallbackState === 'searching' ? (
            <p className="player-error-hint">
              <Loader2 size={14} className="spin" />
              正在其他数据源中查找同名可播影片…
            </p>
          ) : null}
          {fallbackState === 'none' && onFallback ? (
            <p className="player-error-hint">其他数据源未找到同名可播版本，可点击下方「搜索其他资源」手动查找。</p>
          ) : null}
          {line ? (
            <span className="player-error-line">
              当前线路：{line.name} · {episode?.name || '正片'}
            </span>
          ) : null}
          <div className="player-error-actions">
            <button type="button" className="btn btn-primary" onClick={reloadStream}>
              <RotateCcw size={16} />
              重新加载
            </button>
            {altLineIndex >= 0 ? (
              <button type="button" className="btn btn-glass" onClick={switchToAltLine}>
                切换线路
              </button>
            ) : null}
            {onSearchOther ? (
              <button type="button" className="btn btn-glass" onClick={() => onSearchOther(session.item.name)}>
                <Search size={16} />
                搜索其他资源
              </button>
            ) : null}
            <button type="button" className="btn btn-glass" onClick={() => setDrawerOpen(true)}>
              <ListVideo size={16} />
              选集
            </button>
          </div>
        </div>
      ) : null}

      <div className="player-topbar" onMouseEnter={handleControlsEnter} onMouseLeave={handleControlsLeave}>
        <button type="button" className="ptb-btn" onClick={handleClose} title="返回 (Esc)">
          <ArrowLeft size={22} />
        </button>
        <div className="ptb-title">
          <h2>{item.name}</h2>
          <span>
            {episode ? episode.name : '正片'}
            {line ? ` · ${line.name}` : ''}
          </span>
        </div>
        <div className="ptb-right">
          <span className="ptb-chip">
            <i style={{ background: sourceColor }} />
            {source?.name || '数据源'}
          </span>
          {settings.proxyEnabled && info.proxyBase ? (
            <span className="ptb-chip ptb-chip-dim">
              <ShieldCheck size={13} />
              本地代理
            </span>
          ) : null}
        </div>
      </div>

      {drawerOpen ? (
        <aside
          className="episode-drawer"
          onClick={(event) => event.stopPropagation()}
          onMouseEnter={handleControlsEnter}
          onMouseLeave={handleControlsLeave}
        >
          <div className="drawer-head">
            <div>
              <h3>选集播放</h3>
              <p>{item.name}</p>
            </div>
            <button
              type="button"
              className="drawer-close"
              title="关闭选集 (Esc)"
              onClick={() => {
                setDrawerOpen(false);
                pokeControls();
              }}
            >
              <X size={18} />
            </button>
          </div>
          <div className="drawer-body">
            {item.lines.length === 0 ? (
              <div className="drawer-empty">该影片暂无可播放剧集</div>
            ) : (
              <>
                <div className="drawer-section-label">播放线路</div>
                <div className="drawer-lines">
                  {item.lines.map((l, index) => (
                    <button
                      key={`${l.rawName}-${index}`}
                      type="button"
                      disabled={!l.playable}
                      className={`drawer-line ${index === lineIndex ? 'is-active' : ''} ${
                        !l.playable ? 'is-disabled' : ''
                      }`}
                      onClick={() => selectLine(index)}
                      title={l.playable ? `线路标识：${l.rawName || l.name}` : '网页分享线路，暂不支持直接播放'}
                    >
                      {l.name}
                      <em>{l.playable ? '直连' : '网页'}</em>
                    </button>
                  ))}
                </div>

                {line?.playable ? (
                  <>
                    <div className="drawer-section-label">
                      剧集列表 <span>共 {line.episodes.length} 集</span>
                    </div>
                    <div className="drawer-episodes">
                      {line.episodes.map((ep, index) => {
                        const isCurrent = index === episodeIndex;
                        return (
                          <button
                            key={`${ep.url}-${index}`}
                            ref={isCurrent ? activeEpRef : undefined}
                            type="button"
                            className={`drawer-ep ${isCurrent ? 'is-current' : ''}`}
                            onClick={() => handleSelectEpisode(index)}
                            title={ep.name}
                          >
                            <span>{ep.name}</span>
                            {isCurrent ? (
                              <span className="drawer-ep-state">
                                {playing ? (
                                  <span className="eq-bars" aria-hidden="true">
                                    <i />
                                    <i />
                                    <i />
                                  </span>
                                ) : null}
                                {playing ? '播放中' : '当前集'}
                              </span>
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  </>
                ) : (
                  <div className="drawer-empty">当前线路为网页分享地址，暂不支持直接播放，请切换带「直连」标记的线路。</div>
                )}
              </>
            )}
          </div>
        </aside>
      ) : null}

      <div
        className={`player-controls ${isHiddenControls ? 'is-hidden' : ''}`}
        onMouseEnter={handleControlsEnter}
        onMouseLeave={handleControlsLeave}
        onClick={(event) => event.stopPropagation()}
      >
        <div
          ref={barRef}
          className="pc-progress"
          onPointerDown={handleBarDown}
          onPointerMove={handleBarMove}
          onPointerUp={handleBarUp}
          onPointerCancel={handleBarCancel}
          onPointerLeave={() => {
            if (dragRatio === null) setHoverRatio(null);
          }}
          role="slider"
          aria-label="播放进度"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(currentTime)}
        >
          <div className="pc-track">
            <div className="pc-buf" style={{ width: `${bufferedPct}%` }} />
            <div className="pc-fill" style={{ width: `${playedPct}%` }} />
            <div className="pc-knob" style={{ left: `${playedPct}%` }} />
          </div>
          {hoverRatio !== null && duration > 0 ? (
            <div className="pc-tip" style={{ left: `${clamp(hoverRatio * 100, 3, 97)}%` }}>
              {formatTime(hoverRatio * duration)}
            </div>
          ) : null}
        </div>

        <div className="pc-row">
          <div className="pc-left">
            <button type="button" className="pc-btn pc-btn-main" onClick={togglePlay} title="播放 / 暂停 (空格)">
              {playing ? <Pause size={21} fill="currentColor" strokeWidth={0} /> : <Play size={21} fill="currentColor" strokeWidth={0} />}
            </button>
            <button
              type="button"
              className="pc-btn"
              onClick={playNext}
              disabled={!hasNext}
              title="下一集 (N)"
            >
              <SkipForward size={19} />
            </button>

            <div className="pc-volume">
              <button type="button" className="pc-btn" onClick={toggleMute} title="静音 (M)">
                {muted || volume === 0 ? <VolumeX size={19} /> : volume < 0.5 ? <Volume1 size={19} /> : <Volume2 size={19} />}
              </button>
              <input
                className="pc-volume-slider"
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={muted ? 0 : volume}
                style={{ '--fill': `${(muted ? 0 : volume) * 100}%` } as CSSProperties}
                onChange={(event) => changeVolume(Number(event.target.value))}
                aria-label="音量"
              />
            </div>

            <div className="pc-menu-wrap">
              <button
                type="button"
                className={`pc-btn ${menu === 'brightness' ? 'is-active' : ''} ${
                  brightness !== 1 ? 'pc-btn-adjusted' : ''
                }`}
                onClick={() => setMenu(menu === 'brightness' ? null : 'brightness')}
                title="画面亮度 ([ / ] 调整，\\ 恢复)"
                aria-label="画面亮度"
              >
                <Sun size={19} />
              </button>
              {menu === 'brightness' ? (
                <div className="pc-popover pc-popover-left pc-popover-brightness">
                  <div className="pc-popover-title pc-brightness-title">
                    <span>画面亮度</span>
                    <em>{Math.round(brightness * 100)}%</em>
                  </div>
                  <div className="pc-brightness-row">
                    <button
                      type="button"
                      className="pc-brightness-step"
                      onClick={() => applyBrightness(brightness - 0.1, { silent: true })}
                      title="降低亮度 ([)"
                    >
                      −
                    </button>
                    <input
                      className="pc-brightness-slider"
                      type="range"
                      min={BRIGHTNESS_MIN * 100}
                      max={BRIGHTNESS_MAX * 100}
                      step={5}
                      value={Math.round(brightness * 100)}
                      style={
                        {
                          '--fill': `${((brightness * 100 - BRIGHTNESS_MIN * 100) / ((BRIGHTNESS_MAX - BRIGHTNESS_MIN) * 100)) * 100}%`,
                        } as CSSProperties
                      }
                      onChange={(event) => applyBrightness(Number(event.target.value) / 100, { silent: true })}
                      aria-label="画面亮度滑杆"
                    />
                    <button
                      type="button"
                      className="pc-brightness-step"
                      onClick={() => applyBrightness(brightness + 0.1, { silent: true })}
                      title="提高亮度 (])"
                    >
                      +
                    </button>
                  </div>
                  <div className="pc-brightness-presets">
                    {BRIGHTNESS_PRESETS.map((value) => (
                      <button
                        key={value}
                        type="button"
                        className={`pc-brightness-chip ${Math.abs(brightness - value) < 0.005 ? 'is-active' : ''}`}
                        onClick={() => applyBrightness(value, { silent: true })}
                      >
                        {Math.round(value * 100)}%
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="pc-option pc-brightness-reset"
                    onClick={() => applyBrightness(1, { silent: true })}
                    disabled={brightness === 1}
                  >
                    <span>恢复默认 100%</span>
                    <RotateCcw size={14} />
                  </button>
                </div>
              ) : null}
            </div>

            <span className="pc-time">
              {formatTime(displayTime)} <i>/</i> {formatTime(duration)}
            </span>
          </div>

          <div className="pc-right">
            <button
              type="button"
              className={`pc-btn pc-btn-text ${drawerOpen ? 'is-active' : ''}`}
              onClick={() => {
                setDrawerOpen((v) => !v);
                setMenu(null);
              }}
              title="选集"
            >
              <ListVideo size={19} />
              <span>选集</span>
            </button>

            <div className="pc-menu-wrap">
              <button
                type="button"
                className={`pc-btn pc-btn-text ${menu === 'repair' ? 'is-active' : ''} ${
                  repair.enabled ? 'pc-btn-adjusted' : ''
                }`}
                onClick={() => setMenu(menu === 'repair' ? null : 'repair')}
                title={`画面修复${repair.enabled ? '：已开启' : ''}`}
              >
                <WandSparkles size={18} />
                <span>修复</span>
              </button>
              {menu === 'repair' ? (
                <div className="pc-popover pc-popover-repair">
                  <div className="pc-popover-title pc-brightness-title">
                    <span>画面修复</span>
                    <em>{activeRepairLabel}</em>
                  </div>
                  <div className="pc-repair-presets">
                    {REPAIR_PRESETS.map((preset) => (
                      <button
                        key={preset.key}
                        type="button"
                        className={`pc-brightness-chip ${activeRepairPreset === preset.key ? 'is-active' : ''}`}
                        onClick={() =>
                          applyRepair(preset.enabled ? { ...preset.values, enabled: true } : { enabled: false })
                        }
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                  <div className="pc-repair-sliders">
                    {REPAIR_SLIDERS.map((item) => {
                      const value = repair[item.key];
                      const fill = ((value - item.min) / (item.max - item.min)) * 100;
                      return (
                        <label className="pc-repair-row" key={item.key}>
                          <span className="pc-repair-name">{item.label}</span>
                          <input
                            className="pc-repair-slider"
                            type="range"
                            min={item.min}
                            max={item.max}
                            step={1}
                            value={value}
                            style={{ '--fill': `${fill}%` } as CSSProperties}
                            onChange={(event) =>
                              applyRepair({ [item.key]: Number(event.target.value), enabled: true })
                            }
                            aria-label={item.label}
                          />
                          <em className="pc-repair-val">
                            {value}
                            {item.unit}
                          </em>
                        </label>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    className="pc-option pc-brightness-reset"
                    onClick={() => applyRepair({ enabled: false })}
                    disabled={!repair.enabled}
                  >
                    <span>关闭画面修复</span>
                    <RotateCcw size={14} />
                  </button>
                  <div className="pc-fit-hint">实时作用于当前画面，设置自动保存；调节滑杆会自动开启修复</div>
                </div>
              ) : null}
            </div>

            <div className="pc-menu-wrap">
              <button
                type="button"
                className={`pc-btn pc-btn-text ${menu === 'fit' ? 'is-active' : ''}`}
                onClick={() => setMenu(menu === 'fit' ? null : 'fit')}
                title={`画面适配：${currentFitLabel}`}
              >
                <Scaling size={18} />
                <span>画面</span>
              </button>
              {menu === 'fit' ? (
                <div className="pc-popover pc-popover-fit">
                  <div className="pc-popover-title">画面适配</div>
                  {FIT_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      className={`pc-option ${settings.playerFit === opt.value ? 'is-active' : ''}`}
                      onClick={() => updateSettings({ playerFit: opt.value })}
                      title={opt.hint}
                    >
                      <span>{opt.label}</span>
                      {settings.playerFit === opt.value ? <Check size={15} /> : null}
                    </button>
                  ))}
                  <div className="pc-popover-sep" />
                  <button
                    type="button"
                    className={`pc-option ${settings.playerAutoCrop ? 'is-active' : ''}`}
                    onClick={() => updateSettings({ playerAutoCrop: !settings.playerAutoCrop })}
                    title="自动识别并裁掉片源自带的上下 / 左右黑边"
                  >
                    <span>自动裁片源黑边</span>
                    {settings.playerAutoCrop ? <Check size={15} /> : null}
                  </button>
                  <div className="pc-fit-hint">
                    {settings.playerFit === 'contain'
                      ? '完整显示：窗口比例不符时仍会有黑边'
                      : '画面已铺满窗口，不留黑边'}
                  </div>
                </div>
              ) : null}
            </div>

            <div className="pc-menu-wrap">
              <button
                type="button"
                className={`pc-btn pc-btn-text ${menu === 'speed' ? 'is-active' : ''}`}
                onClick={() => setMenu(menu === 'speed' ? null : 'speed')}
                title="播放速度"
              >
                {speed}x
              </button>
              {menu === 'speed' ? (
                <div className="pc-popover">
                  <div className="pc-popover-title">播放速度</div>
                  {SPEEDS.map((value) => (
                    <button
                      key={value}
                      type="button"
                      className={`pc-option ${speed === value ? 'is-active' : ''}`}
                      onClick={() => {
                        setSpeed(value);
                        setMenu(null);
                      }}
                    >
                      <span>{value === 1 ? '1.0x 正常' : `${value}x`}</span>
                      {speed === value ? <Check size={15} /> : null}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>

            {levels.length > 1 ? (
              <div className="pc-menu-wrap">
                <button
                  type="button"
                  className={`pc-btn pc-btn-text ${menu === 'quality' ? 'is-active' : ''}`}
                  onClick={() => setMenu(menu === 'quality' ? null : 'quality')}
                  title="清晰度"
                >
                  {currentQualityLabel}
                </button>
                {menu === 'quality' ? (
                  <div className="pc-popover">
                    <div className="pc-popover-title">清晰度</div>
                    <button
                      type="button"
                      className={`pc-option ${manualLevel === -1 ? 'is-active' : ''}`}
                      onClick={() => applyLevel(-1)}
                    >
                      <span>自动</span>
                      {manualLevel === -1 ? <Check size={15} /> : null}
                    </button>
                    {levels.map((option) => (
                      <button
                        key={option.index}
                        type="button"
                        className={`pc-option ${manualLevel === option.index ? 'is-active' : ''}`}
                        onClick={() => applyLevel(option.index)}
                      >
                        <span>{option.label}</span>
                        {manualLevel === option.index ? <Check size={15} /> : null}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}

            <button
              type="button"
              className={`pc-btn ${pipActive ? 'is-active' : ''}`}
              onClick={() => void togglePiP()}
              title="画中画 (P)"
            >
              <PictureInPicture2 size={19} />
            </button>
            <button type="button" className="pc-btn" onClick={toggleFullscreen} title="全屏 (F)">
              {isFullscreen ? <Minimize2 size={19} /> : <Maximize size={19} />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
