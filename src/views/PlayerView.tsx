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
  ShieldCheck,
  SkipForward,
  Sun,
  Volume1,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { getDefaultLineIndex, isLikelyMediaUrl } from '../services/api';
import type { PlaybackSession } from '../types';
import { clamp, formatTime } from '../utils/format';

interface PlayerViewProps {
  session: PlaybackSession;
  onClose: () => void;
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

export function PlayerView({ session, onClose }: PlayerViewProps) {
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
  const [speed, setSpeed] = useState(1);
  const [levels, setLevels] = useState<QualityOption[]>([]);
  const [manualLevel, setManualLevel] = useState(-1);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [menu, setMenu] = useState<'speed' | 'quality' | 'brightness' | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [pipActive, setPipActive] = useState(false);
  const [dragRatio, setDragRatio] = useState<number | null>(null);
  const [hoverRatio, setHoverRatio] = useState<number | null>(null);
  const [retryKey, setRetryKey] = useState(0);

  const pendingSeekRef = useRef(session.startTime && session.startTime > 5 ? session.startTime : 0);
  const completedRef = useRef(false);
  const lastSaveRef = useRef(0);
  const progressRef = useRef({ currentTime: 0, duration: 0, lineIndex: initialLineIndex, episodeIndex: initialEpisodeIndex });
  progressRef.current.lineIndex = lineIndex;
  progressRef.current.episodeIndex = episodeIndex;

  const speedRef = useRef(speed);
  const brightnessRef = useRef(brightness);
  const brightnessSaveRef = useRef<number | null>(null);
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

  /* ---------------- 播放核心：根据线路 / 剧集 / 重试创建 HLS 或直连视频 ---------------- */
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    destroyHls();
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
        maxBufferLength: 60,
        maxMaxBufferLength: 180,
        maxBufferSize: 200 * 1024 * 1024,
        maxBufferHole: 0.5,
        backBufferLength: 30,
        startFragPrefetch: true,
        maxStarvationDelay: 6,
        maxLoadingDelay: 6,
        abrBandWidthUpFactor: 0.5,
        fragLoadingTimeOut: 30_000,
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
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRetries < 2) {
          mediaRetries += 1;
          hls.recoverMediaError();
          return;
        }
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRetries < 2) {
          networkRetries += 1;
          hls.startLoad();
          return;
        }
        let message = '视频流加载失败，请重试或切换线路';
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) message = '网络异常，视频流加载失败，请重试或切换线路';
        else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) message = '视频解码失败，请切换清晰度或线路后重试';
        setError(message);
        setWaiting(false);
        setPlaying(false);
        hideSpinner();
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
    return () => {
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

  return (
    <div
      ref={containerRef}
      className={`player-overlay ${isHiddenControls ? 'controls-hidden' : ''} ${isFullscreen ? 'is-fullscreen' : ''}`}
      onMouseMove={pokeControls}
      onPointerDown={pokeControls}
    >
      <video
        ref={videoRef}
        className="player-video"
        style={brightness === 1 ? undefined : { filter: `brightness(${brightness})` }}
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
