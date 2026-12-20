import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import Hls from 'hls.js';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  List,
  Loader2,
  Maximize,
  Minimize2,
  Pause,
  PictureInPicture2,
  Play,
  RadioTower,
  RefreshCw,
  RotateCcw,
  Scaling,
  Sun,
  Tv2,
  Volume1,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { liveChannelHue, liveMonogram } from '../config/liveChannels';
import type { LiveChannel, VideoFit } from '../types';

interface LivePlayerProps {
  channel: LiveChannel;
  channels: LiveChannel[];
  onSwitchChannel: (channel: LiveChannel) => void;
  onClose: () => void;
}

const BRIGHTNESS_MIN = 0.5;
const BRIGHTNESS_MAX = 2;
const BRIGHTNESS_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const BRIGHTNESS_SAVE_DELAY_MS = 260;
const SPINNER_DELAY_MS = 600;

const FIT_OPTIONS: Array<{ value: VideoFit; label: string; hint: string }> = [
  { value: 'cover', label: '铺满窗口', hint: '填满整个窗口、不留黑边（会裁掉少量边缘）' },
  { value: 'contain', label: '完整显示', hint: '保留全部画面，窗口比例不符时会出现黑边' },
  { value: 'crop169', label: '裁切为 16:9', hint: '按 16:9 居中裁切后铺满窗口' },
  { value: 'crop43', label: '裁切为 4:3', hint: '按 4:3 居中裁切后铺满窗口' },
  { value: 'crop219', label: '裁切为 21:9', hint: '按 21:9 居中裁切后铺满窗口' },
];

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function buildQualityOptions(levels: Array<{ height?: number; bitrate?: number }>): Array<{ index: number; label: string }> {
  const seen = new Set<string>();
  const out: Array<{ index: number; label: string }> = [];
  levels
    .map((level, index) => ({ index, height: Number(level.height) || 0, bitrate: Number(level.bitrate) || 0 }))
    .sort((a, b) => b.height - a.height || b.bitrate - a.bitrate)
    .forEach((level) => {
      const label = level.height > 0 ? `${level.height}P` : `${Math.max(1, Math.round(level.bitrate / 1000))}K`;
      if (seen.has(label)) return;
      seen.add(label);
      out.push({ index: level.index, label });
    });
  return out;
}

/** 4K 超高清 IPTV 直播播放器（HLS 直播流，经本地代理转发） */
export function LivePlayer({ channel, channels, onSwitchChannel, onClose }: LivePlayerProps) {
  const { settings, updateSettings, toast, proxyUrl, info } = useApp();
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const activeChannelRef = useRef<HTMLButtonElement | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const hoverControlsRef = useRef(false);
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const updateSettingsRef = useRef(updateSettings);
  updateSettingsRef.current = updateSettings;

  const [lineIndex, setLineIndex] = useState(0);
  const [retryKey, setRetryKey] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState(true);
  const [spinner, setSpinner] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [volume, setVolume] = useState(() => clamp(settings.defaultVolume, 0, 1));
  const [muted, setMuted] = useState(false);
  const [brightness, setBrightness] = useState(() =>
    clamp(settings.playerBrightness ?? 1, BRIGHTNESS_MIN, BRIGHTNESS_MAX)
  );
  const [stageSize, setStageSize] = useState({ w: 0, h: 0 });
  const [videoSize, setVideoSize] = useState({ w: 0, h: 0 });
  const [levels, setLevels] = useState<Array<{ index: number; label: string }>>([]);
  const [manualLevel, setManualLevel] = useState(-1);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [menu, setMenu] = useState<'brightness' | 'fit' | 'quality' | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [pipActive, setPipActive] = useState(false);

  const brightnessRef = useRef(brightness);
  brightnessRef.current = brightness;
  const brightnessSaveRef = useRef<number | null>(null);
  const volumeRef = useRef(volume);
  volumeRef.current = volume;
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const menuRef = useRef(menu);
  menuRef.current = menu;
  const drawerOpenRef = useRef(drawerOpen);
  drawerOpenRef.current = drawerOpen;

  const channelIndex = useMemo(() => channels.findIndex((item) => item.id === channel.id), [channels, channel.id]);
  const hasPrev = channels.length > 1;
  const currentUrl = channel.urls[lineIndex] || channel.urls[0] || '';
  const hasAltLine = channel.urls.length > 1;
  const currentFitLabel = FIT_OPTIONS.find((opt) => opt.value === settings.playerFit)?.label || '铺满窗口';

  /* 频道按分组归类，供频道抽屉展示 */
  const groupedChannels = useMemo(() => {
    const map = new Map<string, LiveChannel[]>();
    for (const item of channels) {
      const list = map.get(item.group) || [];
      list.push(item);
      map.set(item.group, list);
    }
    return Array.from(map.entries());
  }, [channels]);

  /* ---------------- 缓冲提示防抖 ---------------- */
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

  function handleControlsEnter() {
    hoverControlsRef.current = true;
    setControlsVisible(true);
  }

  function handleControlsLeave() {
    hoverControlsRef.current = false;
    pokeControls();
  }

  const controlsHidden = !controlsVisible && !drawerOpen && !menu && !error;

  /* ---------------- 画面亮度 ---------------- */
  const applyBrightness = useCallback((value: number, silent = false) => {
    const next = Math.round(clamp(value, BRIGHTNESS_MIN, BRIGHTNESS_MAX) * 100) / 100;
    brightnessRef.current = next;
    setBrightness(next);
    if (brightnessSaveRef.current !== null) window.clearTimeout(brightnessSaveRef.current);
    brightnessSaveRef.current = window.setTimeout(() => {
      brightnessSaveRef.current = null;
      updateSettingsRef.current({ playerBrightness: brightnessRef.current });
    }, BRIGHTNESS_SAVE_DELAY_MS);
    if (!silent) toastRef.current(`画面亮度 ${Math.round(next * 100)}%`, 'info');
  }, []);

  /* ---------------- 画面尺寸与适配 ---------------- */
  const syncVideoSize = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (w > 0 && h > 0) setVideoSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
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

  const layout = useMemo(() => {
    const { w: sw, h: sh } = stageSize;
    const { w: vw, h: vh } = videoSize;
    if (!sw || !sh || !vw || !vh) return null;
    const fit = settings.playerFit;
    let cx = 0;
    let cy = 0;
    let cw = vw;
    let ch = vh;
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
  }, [stageSize, videoSize, settings.playerFit]);

  /* ---------------- HLS 直播流加载 ---------------- */
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (hlsRef.current) {
      try {
        hlsRef.current.destroy();
      } catch {
        // ignore
      }
      hlsRef.current = null;
    }
    setError(null);
    setWaiting(true);
    showSpinnerNow();
    setPlaying(false);
    setLevels([]);
    setManualLevel(-1);
    setVideoSize({ w: 0, h: 0 });

    if (!currentUrl) {
      setError('该频道暂无可用的直播地址');
      setWaiting(false);
      hideSpinner();
      return;
    }

    const proxiedUrl = proxyUrl(currentUrl, channel.referer || '');
    let cancelled = false;
    let fatalHandled = false;
    let mediaRecovered = false;
    let networkRetried = false;

    const fail = (message: string) => {
      if (cancelled || fatalHandled) return;
      fatalHandled = true;
      if (lineIndex + 1 < channel.urls.length) {
        toastRef.current(`「${channel.name}」当前线路不可用，已切换备用线路`, 'info');
        setError(null);
        setWaiting(true);
        showSpinnerNow();
        setLineIndex(lineIndex + 1);
        return;
      }
      setError(message);
      setWaiting(false);
      hideSpinner();
    };

    if (!Hls.isSupported()) {
      video.src = proxiedUrl;
      video.load();
      void video.play().catch(() => undefined);
      return () => {
        cancelled = true;
        video.removeAttribute('src');
        video.load();
      };
    }

    const hls = new Hls({
      enableWorker: true,
      lowLatencyMode: false,
      liveSyncDurationCount: 3,
      liveMaxLatencyDurationCount: 8,
      maxBufferLength: 30,
      maxMaxBufferLength: 60,
      backBufferLength: 30,
      manifestLoadingTimeOut: 9000,
      manifestLoadingMaxRetry: 1,
      manifestLoadingRetryDelay: 400,
      levelLoadingTimeOut: 9000,
      levelLoadingMaxRetry: 1,
      fragLoadingTimeOut: 16000,
      fragLoadingMaxRetry: 2,
    });
    hlsRef.current = hls;

    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      if (cancelled) return;
      setLevels(buildQualityOptions(hls.levels || []));
      const result = video.play();
      if (result && typeof result.catch === 'function') result.catch(() => undefined);
    });

    hls.on(Hls.Events.LEVEL_SWITCHED, () => {
      if (cancelled) return;
      syncVideoSize();
    });

    hls.on(Hls.Events.ERROR, (_event, data) => {
      if (cancelled || !data.fatal) return;
      const detail = String(data.details || '');
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
        if (!mediaRecovered) {
          mediaRecovered = true;
          try {
            hls.recoverMediaError();
            return;
          } catch {
            // fall through to error panel
          }
        }
        fail('直播流无法解码：该频道可能使用 HEVC / H.265 或 AVS2 编码，当前系统解码器不支持，请切换其他频道');
        return;
      }
      if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
        if (!networkRetried && !/manifestLoadError|manifestLoadTimeOut/i.test(detail)) {
          networkRetried = true;
          try {
            hls.startLoad();
            return;
          } catch {
            // fall through
          }
        }
        fail('直播源连接失败或已失效（可能源站限流、频道下线或网络不通），可点击重试或切换频道');
        return;
      }
      fail('直播流加载失败，请重试或切换其他频道');
    });

    try {
      hls.attachMedia(video);
      hls.loadSource(proxiedUrl);
    } catch {
      fail('直播播放器初始化失败');
    }

    return () => {
      cancelled = true;
      try {
        hls.destroy();
      } catch {
        // ignore
      }
      if (hlsRef.current === hls) hlsRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channel.id, currentUrl, lineIndex, retryKey, proxyUrl, channel.referer, channel.name, channel.urls.length]);

  /* ---------------- 音量联动 ---------------- */
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.volume = volume;
  }, [volume]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = muted;
  }, [muted]);

  /* ---------------- 全屏 / 画中画 ---------------- */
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

  /* 关闭弹层 */
  useEffect(() => {
    if (!menu) return;
    const handler = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest('.pc-menu-wrap')) setMenu(null);
    };
    window.addEventListener('pointerdown', handler, true);
    return () => window.removeEventListener('pointerdown', handler, true);
  }, [menu]);

  /* 频道抽屉自动滚动到当前频道 */
  useEffect(() => {
    if (!drawerOpen) return;
    const timer = window.setTimeout(() => {
      activeChannelRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [drawerOpen, channel.id]);

  /* 自动隐藏控制栏 */
  useEffect(() => {
    pokeControls();
    return () => {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
      clearSpinnerTimer();
      if (brightnessSaveRef.current !== null) window.clearTimeout(brightnessSaveRef.current);
    };
  }, [pokeControls, clearSpinnerTimer]);

  /* ---------------- 控制函数 ---------------- */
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
    pokeControls();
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
    pokeControls();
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
    setError(null);
    setWaiting(true);
    setVideoSize({ w: 0, h: 0 });
    showSpinnerNow();
    setRetryKey((k) => k + 1);
    pokeControls();
  }

  function switchLine() {
    if (!hasAltLine) {
      reloadStream();
      return;
    }
    const next = (lineIndex + 1) % channel.urls.length;
    setError(null);
    setWaiting(true);
    showSpinnerNow();
    setLineIndex(next);
    pokeControls();
  }

  function switchToChannel(index: number) {
    if (channels.length === 0) return;
    const target = channels[index];
    if (!target) return;
    if (target.id === channel.id) {
      setDrawerOpen(false);
      const video = videoRef.current;
      if (error) reloadStream();
      else if (video && video.paused) void video.play().catch(() => undefined);
      return;
    }
    onSwitchChannel(target);
  }

  function switchRelative(delta: number) {
    if (!hasPrev) return;
    const nextIndex = (channelIndex + delta + channels.length) % channels.length;
    switchToChannel(nextIndex);
  }

  function handleClose() {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    if (document.pictureInPictureElement) void document.exitPictureInPicture().catch(() => undefined);
    onClose();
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
    } else if (key === 'ArrowLeft') {
      event.preventDefault();
      switchRelative(-1);
    } else if (key === 'ArrowRight') {
      event.preventDefault();
      switchRelative(1);
    } else if (key === 'ArrowUp') {
      event.preventDefault();
      changeVolume(volumeRef.current + 0.05);
    } else if (key === 'ArrowDown') {
      event.preventDefault();
      changeVolume(volumeRef.current - 0.05);
    } else if (lower === 'm') {
      event.preventDefault();
      toggleMute();
    } else if (lower === 'f') {
      event.preventDefault();
      toggleFullscreen();
    } else if (lower === 'p') {
      event.preventDefault();
      void togglePiP();
    } else if (key === '[') {
      event.preventDefault();
      applyBrightness(brightnessRef.current - 0.1);
    } else if (key === ']') {
      event.preventDefault();
      applyBrightness(brightnessRef.current + 0.1);
    } else if (key === '\\') {
      event.preventDefault();
      applyBrightness(1);
    } else if (key === 'Escape') {
      event.preventDefault();
      if (menuRef.current) setMenu(null);
      else if (drawerOpenRef.current) setDrawerOpen(false);
      else if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
      else handleClose();
    }
  };

  useEffect(() => {
    const handler = (event: KeyboardEvent) => keyHandlerRef.current(event);
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const resolutionLabel =
    videoSize.w > 0 && videoSize.h > 0 ? `${videoSize.w}×${videoSize.h}` : '';
  const isActual4k = videoSize.w >= 3200 || videoSize.h >= 1800;
  const videoStyle: CSSProperties = {
    filter: brightness !== 1 ? `brightness(${brightness})` : undefined,
    ...(layout ? { width: layout.width, height: layout.height, left: layout.left, top: layout.top } : null),
  };

  return (
    <div
      ref={containerRef}
      className={`player-overlay live-player ${controlsHidden ? 'controls-hidden' : ''}`}
      onClick={togglePlay}
      onMouseMove={pokeControls}
      onDoubleClick={toggleFullscreen}
    >
      <video
        ref={videoRef}
        className="player-video live-video"
        style={videoStyle}
        playsInline
        autoPlay
        onClick={(event) => event.stopPropagation()}
        onLoadedMetadata={(event) => {
          syncVideoSize();
          const video = event.currentTarget;
          video.volume = volumeRef.current;
          video.muted = mutedRef.current;
          setWaiting(false);
        }}
        onPlaying={() => {
          setWaiting(false);
          setError(null);
          setPlaying(true);
          hideSpinner();
          syncVideoSize();
        }}
        onPlay={() => {
          setPlaying(true);
          pokeControls();
        }}
        onPause={() => {
          setPlaying(false);
          setControlsVisible(true);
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
        onError={() => {
          if (hlsRef.current) return;
          setError('直播流加载失败，请重试或切换频道');
          setWaiting(false);
          hideSpinner();
        }}
        onContextMenu={(event) => event.preventDefault()}
      />

      {spinner && !error ? (
        <div className="player-spinner">
          <Loader2 size={38} className="spin" />
          <span>正在连接直播信号…</span>
        </div>
      ) : null}

      {!playing && !waiting && !error ? (
        <button
          type="button"
          className="player-bigplay"
          onClick={(event) => {
            event.stopPropagation();
            togglePlay();
          }}
          aria-label="播放"
        >
          <Play size={34} fill="currentColor" strokeWidth={0} />
        </button>
      ) : null}

      {error ? (
        <div className="player-error" onClick={(event) => event.stopPropagation()}>
          <div className="player-error-icon">
            <AlertTriangle size={26} />
          </div>
          <h3>无法播放该直播频道</h3>
          <p>{error}</p>
          <span className="player-error-line">
            {channel.name} · {channel.group} · 线路 {lineIndex + 1}/{channel.urls.length}
          </span>
          <div className="player-error-actions">
            <button type="button" className="btn btn-primary" onClick={reloadStream}>
              <RefreshCw size={16} />
              重新加载
            </button>
            {hasAltLine ? (
              <button type="button" className="btn btn-glass" onClick={switchLine}>
                <RadioTower size={16} />
                切换备用线路
              </button>
            ) : null}
            <button
              type="button"
              className="btn btn-glass"
              onClick={(event) => {
                event.stopPropagation();
                setDrawerOpen(true);
              }}
            >
              <List size={16} />
              频道列表
            </button>
          </div>
        </div>
      ) : null}

      <div className="player-topbar live-topbar" onMouseEnter={handleControlsEnter} onMouseLeave={handleControlsLeave}>
        <button type="button" className="ptb-btn" onClick={handleClose} title="返回直播频道列表 (Esc)">
          <ArrowLeft size={22} />
        </button>
        <div className="ptb-title">
          <h2>
            <span className="live-title-dot" />
            {channel.name}
          </h2>
          <span>
            {channel.group} · 线路 {lineIndex + 1}/{channel.urls.length} · 直播
            {playing ? '' : ' · 已暂停'}
          </span>
        </div>
        <div className="ptb-right">
          <span className="ptb-chip ptb-chip-live">
            <i />
            LIVE
          </span>
          {channel.quality === '4K' || isActual4k ? <span className="ptb-chip ptb-chip-4k">4K 超高清</span> : null}
          {resolutionLabel ? (
            <span className="ptb-chip ptb-chip-dim">
              <Tv2 size={13} />
              {resolutionLabel}
            </span>
          ) : null}
          {settings.proxyEnabled && info.proxyBase ? (
            <span className="ptb-chip ptb-chip-dim">
              <RadioTower size={13} />
              本地代理
            </span>
          ) : null}
        </div>
      </div>

      {drawerOpen ? (
        <aside
          className="episode-drawer live-drawer"
          onClick={(event) => event.stopPropagation()}
          onMouseEnter={handleControlsEnter}
          onMouseLeave={handleControlsLeave}
        >
          <div className="drawer-head">
            <div>
              <h3>直播频道</h3>
              <p>
                共 {channels.length} 个频道 · 当前：{channel.name}
              </p>
            </div>
            <button
              type="button"
              className="drawer-close"
              title="关闭频道列表 (Esc)"
              onClick={() => {
                setDrawerOpen(false);
                pokeControls();
              }}
            >
              <X size={18} />
            </button>
          </div>
          <div className="drawer-body">
            {groupedChannels.map(([groupName, list]) => (
              <div key={groupName} className="live-drawer-group">
                <div className="drawer-section-label">
                  {groupName} <span>{list.length} 个频道</span>
                </div>
                <div className="drawer-episodes live-channel-list">
                  {list.map((item) => {
                    const index = channels.findIndex((c) => c.id === item.id);
                    const isCurrent = item.id === channel.id;
                    return (
                      <button
                        key={item.id}
                        ref={isCurrent ? activeChannelRef : undefined}
                        type="button"
                        className={`drawer-ep live-channel-btn ${isCurrent ? 'is-current' : ''}`}
                        onClick={() => switchToChannel(index)}
                        title={item.name}
                      >
                        <span className="live-channel-avatar" style={{ '--ch-hue': liveChannelHue(item.id) } as CSSProperties}>
                          {liveMonogram(item.name)}
                        </span>
                        <span className="live-channel-name">{item.name}</span>
                        {item.quality === '4K' ? <em className="live-channel-tag">4K</em> : null}
                        {isCurrent ? (
                          <span className="drawer-ep-state live-channel-state">
                            {playing ? (
                              <span className="eq-bars" aria-hidden="true">
                                <i />
                                <i />
                                <i />
                              </span>
                            ) : null}
                            {playing ? '播放中' : '当前'}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </aside>
      ) : null}

      <div
        className={`player-controls ${controlsHidden ? 'is-hidden' : ''}`}
        onMouseEnter={handleControlsEnter}
        onMouseLeave={handleControlsLeave}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="pc-row">
          <div className="pc-left">
            <button type="button" className="pc-btn pc-btn-main" onClick={togglePlay} title="播放 / 暂停 (空格)">
              {playing ? <Pause size={21} fill="currentColor" strokeWidth={0} /> : <Play size={21} fill="currentColor" strokeWidth={0} />}
            </button>
            <button
              type="button"
              className="pc-btn"
              onClick={() => switchRelative(-1)}
              disabled={!hasPrev}
              title="上一频道 (←)"
            >
              <ChevronLeft size={20} />
            </button>
            <button
              type="button"
              className="pc-btn"
              onClick={() => switchRelative(1)}
              disabled={!hasPrev}
              title="下一频道 (→)"
            >
              <ChevronRight size={20} />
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
                className={`pc-btn ${menu === 'brightness' ? 'is-active' : ''} ${brightness !== 1 ? 'pc-btn-adjusted' : ''}`}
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
                      onClick={() => applyBrightness(brightness - 0.1, true)}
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
                      onChange={(event) => applyBrightness(Number(event.target.value) / 100, true)}
                      aria-label="画面亮度滑杆"
                    />
                    <button
                      type="button"
                      className="pc-brightness-step"
                      onClick={() => applyBrightness(brightness + 0.1, true)}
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
                        onClick={() => applyBrightness(value, true)}
                      >
                        {Math.round(value * 100)}%
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="pc-option pc-brightness-reset"
                    onClick={() => applyBrightness(1, true)}
                    disabled={brightness === 1}
                  >
                    <span>恢复默认 100%</span>
                    <RotateCcw size={14} />
                  </button>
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
                      onClick={() => {
                        updateSettings({ playerFit: opt.value });
                        setMenu(null);
                      }}
                      title={opt.hint}
                    >
                      <span>{opt.label}</span>
                      {settings.playerFit === opt.value ? <Check size={15} /> : null}
                    </button>
                  ))}
                  <div className="pc-fit-hint">
                    {settings.playerFit === 'contain'
                      ? '完整显示：窗口比例不符时仍会有黑边'
                      : '画面已铺满窗口，不留黑边'}
                  </div>
                </div>
              ) : null}
            </div>
          </div>

          <div className="pc-right">
            <button
              type="button"
              className={`pc-btn pc-btn-text ${drawerOpen ? 'is-active' : ''}`}
              onClick={() => {
                setDrawerOpen((v) => !v);
                setMenu(null);
              }}
              title="频道列表"
            >
              <List size={19} />
              <span>频道</span>
            </button>

            {levels.length > 1 ? (
              <div className="pc-menu-wrap">
                <button
                  type="button"
                  className={`pc-btn pc-btn-text ${menu === 'quality' ? 'is-active' : ''}`}
                  onClick={() => setMenu(menu === 'quality' ? null : 'quality')}
                  title="清晰度"
                >
                  {manualLevel === -1
                    ? '自动'
                    : levels.find((item) => item.index === manualLevel)?.label || '清晰度'}
                </button>
                {menu === 'quality' ? (
                  <div className="pc-popover">
                    <div className="pc-popover-title">清晰度</div>
                    <button
                      type="button"
                      className={`pc-option ${manualLevel === -1 ? 'is-active' : ''}`}
                      onClick={() => {
                        setManualLevel(-1);
                        if (hlsRef.current) hlsRef.current.currentLevel = -1;
                        setMenu(null);
                      }}
                    >
                      <span>自动</span>
                      {manualLevel === -1 ? <Check size={15} /> : null}
                    </button>
                    {levels.map((option) => (
                      <button
                        key={option.index}
                        type="button"
                        className={`pc-option ${manualLevel === option.index ? 'is-active' : ''}`}
                        onClick={() => {
                          setManualLevel(option.index);
                          if (hlsRef.current) hlsRef.current.currentLevel = option.index;
                          setMenu(null);
                        }}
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
