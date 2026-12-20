import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { Film, Flame, RefreshCw, Sparkles, WifiOff } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { resolveSectionCategories } from '../config/sources';
import { fetchClasses, fetchDetail, fetchPage } from '../services/api';
import type { SectionKey, VideoItem } from '../types';
import { formatCount } from '../utils/format';
import { EmptyState } from '../components/EmptyState';
import { HeroCarousel } from '../components/HeroCarousel';
import { PosterCard } from '../components/PosterCard';
import { PosterImage } from '../components/PosterImage';
import { SectionHeader } from '../components/SectionHeader';
import { SectionRow } from '../components/SectionRow';
import { HeroSkeleton, RowSkeleton, GridSkeleton } from '../components/Skeletons';

interface HomeViewProps {
  onOpenDetail: (item: VideoItem) => void;
  onOpenCategory: (section: SectionKey) => void;
  onPlayItem: (item: VideoItem) => void;
}

interface HomeData {
  hero: VideoItem[];
  hot: VideoItem[];
  latest: VideoItem[];
  ranking: VideoItem[];
}

interface ThemeRow {
  key: string;
  title: string;
  subtitle: string;
  section: SectionKey;
  items: VideoItem[];
}

const THEME_CONFIG: Array<{ section: SectionKey; title: string; subtitle: string; prefer: string[] }> = [
  { section: 'movie', title: '动作大片', subtitle: '高燃打斗与硬核视效', prefer: ['动作片', '科幻片'] },
  { section: 'series', title: '人气剧集', subtitle: '口碑热剧持续更新', prefer: ['国产剧', '美国剧'] },
  { section: 'anime', title: '动漫精选', subtitle: '国漫日番一网打尽', prefer: ['国产动漫', '日韩动漫'] },
];

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 6) return '夜深了，看部好片放松一下';
  if (hour < 12) return '上午好，今天想看点什么？';
  if (hour < 18) return '下午好，来一部好片吧';
  return '晚上好，享受沉浸观影时光';
}

export function HomeView({ onOpenDetail, onOpenCategory, onPlayItem }: HomeViewProps) {
  const { activeSource, sources, setActiveSource, history } = useApp();
  const [data, setData] = useState<HomeData | null>(null);
  const [themeRows, setThemeRows] = useState<ThemeRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [themeLoading, setThemeLoading] = useState(false);
  const [error, setError] = useState('');
  const [reloadTick, setReloadTick] = useState(0);
  const runIdRef = useRef(0);

  const sourceId = activeSource.id;
  const sourceApi = activeSource.api;

  const progressMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const h of history) {
      if (h.duration > 0 && h.progress > 5) {
        map.set(`${h.sourceId}-${h.vodId}`, Math.min(1, h.progress / h.duration));
      }
    }
    return map;
  }, [history]);

  const source = activeSource;

  useEffect(() => {
    const rid = ++runIdRef.current;
    setLoading(true);
    setError('');
    setData(null);
    setThemeRows([]);
    setThemeLoading(true);

    (async () => {
      try {
        const [page1, page2] = await Promise.all([fetchPage(source, { page: 1 }), fetchPage(source, { page: 2 })]);
        if (rid !== runIdRef.current) return;
        if (page1.items.length === 0) {
          setData({ hero: [], hot: [], latest: [], ranking: [] });
          setLoading(false);
          return;
        }
        const heroBase = page1.items.slice(0, 5);
        const hot = page1.items.slice(5, 21);
        const latest = page2.items.slice(0, 12);
        const ranking = [...page1.items].sort((a, b) => b.hits - a.hits).slice(0, 8);
        setData({
          hero: heroBase,
          hot: hot.length > 0 ? hot : page1.items.slice(0, 12),
          latest,
          ranking,
        });
        setLoading(false);

        const settled = await Promise.allSettled(heroBase.map((item) => fetchDetail(source, item.id)));
        if (rid !== runIdRef.current) return;
        const hero = heroBase.map((item, index) => {
          const result = settled[index];
          return result.status === 'fulfilled' ? result.value : item;
        });
        setData((prev) => (prev ? { ...prev, hero } : prev));
      } catch (err) {
        if (rid !== runIdRef.current) return;
        setError(err instanceof Error ? err.message : '内容加载失败');
        setLoading(false);
      }
    })();

    (async () => {
      try {
        const classes = await fetchClasses(source).catch(() => []);
        const rows = await Promise.all(
          THEME_CONFIG.map(async (cfg) => {
            const categories = resolveSectionCategories(cfg.section, classes);
            const category =
              cfg.prefer.map((name) => categories.find((c) => c.name === name)).find(Boolean) || categories[0];
            if (!category) return null;
            try {
              const res = await fetchPage(source, { typeId: category.id, page: 1 });
              if (res.items.length === 0) return null;
              return {
                key: `${source.id}-${cfg.section}`,
                title: cfg.title,
                subtitle: cfg.subtitle,
                section: cfg.section,
                items: res.items.slice(0, 12),
              } as ThemeRow;
            } catch {
              return null;
            }
          })
        );
        if (rid !== runIdRef.current) return;
        setThemeRows(rows.filter((row): row is ThemeRow => Boolean(row)));
      } finally {
        if (rid === runIdRef.current) setThemeLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceId, sourceApi, reloadTick]);

  const handleHeroPlay = (item: VideoItem) => {
    if (item.lines.length === 0) {
      onOpenDetail(item);
      return;
    }
    onPlayItem(item);
  };

  return (
    <div className="view home-view">
      <div className="home-topline">
        <div>
          <span className="eyebrow">DISCOVER · {activeSource.name}</span>
          <h1 className="home-greeting">{greeting()}</h1>
        </div>
        <div className="home-tools">
          <div className="source-pills" aria-label="切换数据源">
            {sources
              .filter((s) => s.enabled)
              .map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className={`source-pill ${s.id === activeSource.id ? 'is-active' : ''}`}
                  style={{ '--pill-color': s.color } as CSSProperties}
                  onClick={() => setActiveSource(s.id)}
                  title={`切换到 ${s.name}`}
                >
                  <i />
                  {s.name}
                </button>
              ))}
          </div>
          <button
            type="button"
            className="icon-btn"
            title="刷新推荐"
            onClick={() => setReloadTick((t) => t + 1)}
            disabled={loading}
          >
            <RefreshCw size={16} className={loading ? 'spin' : ''} />
          </button>
        </div>
      </div>

      {loading && !data ? (
        <div className="home-loading">
          <HeroSkeleton />
          <RowSkeleton />
          <GridSkeleton count={6} />
        </div>
      ) : error ? (
        <EmptyState
          icon={WifiOff}
          title="内容加载失败"
          description={error}
          action={
            <button type="button" className="btn btn-primary" onClick={() => setReloadTick((t) => t + 1)}>
              <RefreshCw size={16} />
              重新加载
            </button>
          }
        />
      ) : data && data.hero.length === 0 ? (
        <EmptyState
          icon={Film}
          title="当前数据源暂无内容"
          description="可以尝试切换上方其他数据源，或稍后刷新重试。"
          action={
            <button type="button" className="btn btn-primary" onClick={() => setReloadTick((t) => t + 1)}>
              <RefreshCw size={16} />
              刷新试试
            </button>
          }
        />
      ) : data ? (
        <>
          <HeroCarousel items={data.hero} onPlay={handleHeroPlay} onOpenDetail={onOpenDetail} />

          <SectionRow
            title="热播推荐"
            subtitle="近期更新的人气影视内容"
            icon={<Flame size={18} />}
            items={data.hot}
            onOpen={onOpenDetail}
            getProgress={(item) => progressMap.get(`${item.sourceId}-${item.id}`)}
          />

          <div className="home-split">
            <section className="latest-panel">
              <SectionHeader title="最新上线" subtitle="刚刚更新的院线新片与热播剧集" />
              {data.latest.length > 0 ? (
                <div className="poster-grid poster-grid-latest">
                  {data.latest.map((item) => (
                    <PosterCard
                      key={item.id}
                      item={item}
                      onOpen={onOpenDetail}
                      progress={progressMap.get(`${item.sourceId}-${item.id}`)}
                    />
                  ))}
                </div>
              ) : (
                <div className="panel-placeholder">暂无更多更新内容</div>
              )}
            </section>

            <aside className="ranking-panel">
              <SectionHeader title="热播榜" subtitle="实时人气排行 TOP 8" />
              <ol className="ranking-list">
                {data.ranking.map((item, index) => (
                  <li key={item.id}>
                    <button type="button" className="ranking-item" onClick={() => onOpenDetail(item)}>
                      <span className={`rank-num rank-${index + 1}`}>{String(index + 1).padStart(2, '0')}</span>
                      <span className="rank-thumb">
                        <PosterImage src={item.pic} alt={item.name} />
                      </span>
                      <span className="rank-info">
                        <strong>{item.name}</strong>
                        <em>
                          {[item.typeName, item.remarks].filter(Boolean).join(' · ') || '热门影视'}
                        </em>
                      </span>
                      <span className="rank-heat">
                        {item.score ? (
                          <b>{item.score}</b>
                        ) : formatCount(item.hits) ? (
                          `${formatCount(item.hits)} 热度`
                        ) : (
                          item.year || ''
                        )}
                      </span>
                    </button>
                  </li>
                ))}
              </ol>
            </aside>
          </div>

          {themeLoading ? (
            <RowSkeleton />
          ) : (
            themeRows.map((row) => (
              <SectionRow
                key={row.key}
                title={row.title}
                subtitle={row.subtitle}
                icon={row.section === 'anime' ? <Sparkles size={18} /> : undefined}
                items={row.items}
                onOpen={onOpenDetail}
                getProgress={(item) => progressMap.get(`${item.sourceId}-${item.id}`)}
                onMore={() => onOpenCategory(row.section)}
                moreLabel="进入频道"
              />
            ))
          )}
        </>
      ) : null}
    </div>
  );
}
