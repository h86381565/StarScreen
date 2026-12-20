import { useCallback, useEffect, useRef, useState } from 'react';
import { AppProvider, useApp } from './context/AppContext';
import { fetchDetail, findFallbackPlayback, getDefaultLineIndex } from './services/api';
import type { HistoryItem, LiveChannel, PlaybackSession, Route, VideoItem } from './types';
import { LogoMark } from './components/Logo';
import { Sidebar } from './components/Sidebar';
import { TitleBar } from './components/TitleBar';
import { ToastHost } from './components/ToastHost';
import { CategoryView } from './views/CategoryView';
import { DetailView } from './views/DetailView';
import { FavoritesView } from './views/FavoritesView';
import { HistoryView } from './views/HistoryView';
import { LivePlayer } from './views/LivePlayer';
import { LiveView } from './views/LiveView';
import { HomeView } from './views/HomeView';
import { PlayerView } from './views/PlayerView';
import { SearchView } from './views/SearchView';
import { SettingsView } from './views/SettingsView';

interface NavState {
  past: Route[];
  present: Route;
  future: Route[];
}

function routeKey(route: Route): string {
  switch (route.name) {
    case 'category':
      return `category:${route.section}`;
    case 'search':
      return `search:${route.query}`;
    case 'detail':
      return `detail:${route.sourceId}:${route.vodId}`;
    default:
      return route.name;
  }
}

function AppShell() {
  const { ready, sources, history, settings, toast } = useApp();
  const [nav, setNav] = useState<NavState>(() => ({ past: [], present: { name: 'home' }, future: [] }));
  const [playback, setPlayback] = useState<PlaybackSession | null>(null);
  const [livePlayback, setLivePlayback] = useState<{ channels: LiveChannel[]; channelId: string } | null>(null);
  const [openingKey, setOpeningKey] = useState<string | null>(null);
  const contentRef = useRef<HTMLElement>(null);
  const route = nav.present;
  const activeKey = routeKey(route);

  const navigate = useCallback((next: Route) => {
    setNav((s) => ({ past: [...s.past, s.present], present: next, future: [] }));
  }, []);

  const goBack = useCallback(() => {
    setNav((s) => {
      if (s.past.length === 0) return s;
      const previous = s.past[s.past.length - 1];
      return { past: s.past.slice(0, -1), present: previous, future: [s.present, ...s.future] };
    });
  }, []);

  const goForward = useCallback(() => {
    setNav((s) => {
      if (s.future.length === 0) return s;
      const next = s.future[0];
      return { past: [...s.past, s.present], present: next, future: s.future.slice(1) };
    });
  }, []);

  const handleNav = useCallback((next: Route) => {
    setNav((s) => {
      if (s.present.name === next.name) {
        if (next.name === 'category' && s.present.name === 'category' && s.present.section === next.section) return s;
        if (next.name !== 'category') return s;
      }
      return { past: [...s.past, s.present], present: next, future: [] };
    });
  }, []);

  const switchPlayback = useCallback((next: PlaybackSession) => {
    setPlayback(next);
  }, []);

  /** 当前片源 404 / 失效时，自动在其他已启用数据源中查找同名可播版本 */
  const handleFallback = useCallback(
    async (item: VideoItem, episodeIndex: number, triedSources: string[]) => {
      const next = await findFallbackPlayback(sources, item, episodeIndex, triedSources);
      if (!next) return null;
      const target = sources.find((s) => s.id === next.item.sourceId);
      toast(`「${item.name}」原片源已失效，已自动切换到 ${target?.name || '其他数据源'}`, 'info');
      return next;
    },
    [sources, toast]
  );

  const handleSearch = useCallback((keyword: string) => {
    const query = keyword.trim();
    if (!query) return;
    setNav((s) => ({
      past: s.present.name === 'search' ? s.past : [...s.past, s.present],
      present: { name: 'search', query },
      future: [],
    }));
  }, []);

  const openDetail = useCallback((item: VideoItem) => {
    setNav((s) => ({
      past: [...s.past, s.present],
      present: { name: 'detail', sourceId: item.sourceId, vodId: item.id, preview: item },
      future: [],
    }));
  }, []);

  const startPlayItem = useCallback(
    (item: VideoItem) => {
      if (!item.lines || item.lines.length === 0 || !item.lines.some((line) => line.playable)) {
        openDetail(item);
        return;
      }
      const record = history.find((h) => h.sourceId === item.sourceId && h.vodId === item.id);
      let lineIndex = getDefaultLineIndex(item.lines);
      let episodeIndex = 0;
      let startTime: number | undefined;
      if (record && item.lines[record.lineIndex]?.playable && item.lines[record.lineIndex].episodes[record.episodeIndex]) {
        lineIndex = record.lineIndex;
        episodeIndex = Math.min(record.episodeIndex, item.lines[record.lineIndex].episodes.length - 1);
        if (settings.rememberProgress && !record.completed && record.progress > 5) startTime = record.progress;
      }
      setPlayback({ item, lineIndex, episodeIndex, startTime });
    },
    [history, openDetail, settings.rememberProgress]
  );

  const resumeFromHistory = useCallback(
    async (entry: HistoryItem) => {
      if (openingKey) return;
      const source = sources.find((s) => s.id === entry.sourceId);
      if (!source) {
        toast('该记录所属的数据源已不存在，无法继续播放', 'warning');
        return;
      }
      setOpeningKey(entry.key);
      try {
        const item = await fetchDetail(source, entry.vodId);
        if (item.lines.length === 0) throw new Error('该影片暂无可播放线路');
        let lineIndex = entry.lineIndex;
        let episodeIndex = entry.episodeIndex;
        if (!item.lines[lineIndex]?.playable) {
          const alt = item.lines.findIndex((line) => line.playable);
          if (alt < 0) throw new Error('该影片暂无可直接播放的线路');
          lineIndex = alt;
          episodeIndex = 0;
        }
        episodeIndex = Math.min(Math.max(0, episodeIndex), item.lines[lineIndex].episodes.length - 1);
        setPlayback({
          item,
          lineIndex,
          episodeIndex,
          startTime: settings.rememberProgress && !entry.completed ? entry.progress : undefined,
        });
      } catch (err) {
        toast(err instanceof Error ? err.message : '打开播放失败', 'error');
      } finally {
        setOpeningKey(null);
      }
    },
    [openingKey, settings.rememberProgress, sources, toast]
  );

  const handleDetailBack = useCallback(() => {
    setNav((s) => {
      if (s.past.length === 0) return { past: [], present: { name: 'home' }, future: [] };
      const previous = s.past[s.past.length - 1];
      return { past: s.past.slice(0, -1), present: previous, future: [s.present, ...s.future] };
    });
  }, []);

  useEffect(() => {
    contentRef.current?.scrollTo({ top: 0 });
  }, [activeKey]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (playback) return;
      if (event.altKey && event.key === 'ArrowLeft') {
        event.preventDefault();
        goBack();
      } else if (event.altKey && event.key === 'ArrowRight') {
        event.preventDefault();
        goForward();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [playback, goBack, goForward]);

  if (!ready) {
    return (
      <div className="boot-screen">
        <LogoMark size={60} />
        <h1>
          星幕 <span>StarScreen</span>
        </h1>
        <p>正在加载本地片库…</p>
      </div>
    );
  }

  const titleQuery = route.name === 'search' ? route.query : '';

  const renderView = () => {
    switch (route.name) {
      case 'home':
        return (
          <HomeView
            onOpenDetail={openDetail}
            onOpenCategory={(section) => navigate({ name: 'category', section })}
            onPlayItem={startPlayItem}
          />
        );
      case 'category':
        return <CategoryView section={route.section} onOpenDetail={openDetail} />;
      case 'search':
        return <SearchView query={route.query} onOpenDetail={openDetail} onSearch={handleSearch} />;
      case 'detail':
        return (
          <DetailView
            key={`${route.sourceId}-${route.vodId}`}
            sourceId={route.sourceId}
            vodId={route.vodId}
            preview={route.preview}
            onBack={handleDetailBack}
            onPlay={(session) => setPlayback(session)}
            onOpenDetail={openDetail}
            onSearch={handleSearch}
          />
        );
      case 'live':
        return (
          <LiveView
            onPlayLive={(channel, channels) => {
              setPlayback(null);
              setLivePlayback({ channels, channelId: channel.id });
            }}
          />
        );
      case 'favorites':
        return <FavoritesView onOpenDetail={openDetail} onGoHome={() => navigate({ name: 'home' })} />;
      case 'history':
        return (
          <HistoryView
            onPlay={(entry) => void resumeFromHistory(entry)}
            onGoHome={() => navigate({ name: 'home' })}
            loadingKey={openingKey}
          />
        );
      case 'settings':
        return <SettingsView />;
      default:
        return null;
    }
  };

  return (
    <div className="app-shell">
      <TitleBar
        query={titleQuery}
        canBack={nav.past.length > 0}
        canForward={nav.future.length > 0}
        onBack={goBack}
        onForward={goForward}
        onHome={() => handleNav({ name: 'home' })}
        onSearch={handleSearch}
      />
      <div className="app-body">
        <Sidebar route={route} onNavigate={handleNav} />
        <main className="content" ref={contentRef} key={activeKey}>
          {renderView()}
        </main>
      </div>
      <ToastHost />
      {livePlayback ? (() => {
        const liveChannel = livePlayback.channels.find((item) => item.id === livePlayback.channelId);
        return liveChannel ? (
          <LivePlayer
            key={liveChannel.id}
            channel={liveChannel}
            channels={livePlayback.channels}
            onSwitchChannel={(next) =>
              setLivePlayback((prev) => (prev ? { ...prev, channelId: next.id } : prev))
            }
            onClose={() => setLivePlayback(null)}
          />
        ) : null;
      })() : null}
      {playback ? (
        <PlayerView
          key={`${playback.item.sourceId}-${playback.item.id}`}
          session={playback}
          onClose={() => setPlayback(null)}
          onFallback={handleFallback}
          onSwitchSession={switchPlayback}
          onSearchOther={(query) => {
            setPlayback(null);
            handleSearch(query);
          }}
        />
      ) : null}
    </div>
  );
}

export default function App() {
  return (
    <AppProvider>
      <AppShell />
    </AppProvider>
  );
}
