import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, History, RefreshCw, SearchX, Trash2, WifiOff } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { matchKind, matchedPerson, searchSource } from '../services/api';
import type { VideoItem } from '../types';
import { EmptyState } from '../components/EmptyState';
import { GridSkeleton } from '../components/Skeletons';
import { PosterCard } from '../components/PosterCard';

interface SearchViewProps {
  query: string;
  onOpenDetail: (item: VideoItem) => void;
  onSearch: (keyword: string) => void;
}

const HOT_KEYWORDS = ['庆余年', '三体', '流浪地球', '刘亦菲', '沈腾', '张艺谋'];

export function SearchView({ query, onOpenDetail, onSearch }: SearchViewProps) {
  const { sources, activeSource, settings, addSearchHistory, clearSearchHistory, prefetchImages } = useApp();
  const searchHistory = settings.searchHistory;
  const [bySource, setBySource] = useState<Record<string, VideoItem[]>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<string>('all');
  const [reloadTick, setReloadTick] = useState(0);
  const runIdRef = useRef(0);

  const enabledSources = useMemo(() => sources.filter((s) => s.enabled), [sources]);
  const enabledRef = useRef(enabledSources);
  enabledRef.current = enabledSources;
  const sourcesKey = enabledSources.map((s) => `${s.id}::${s.api}`).join('|');

  const sourceById = useMemo(() => new Map(sources.map((s) => [s.id, s])), [sources]);

  useEffect(() => {
    setFilter('all');
    addSearchHistory(query);
    const rid = ++runIdRef.current;
    const list = enabledRef.current;
    setLoading(true);
    setBySource({});
    setErrors({});

    (async () => {
      const settled = await Promise.allSettled(
        list.map(async (source) => ({ id: source.id, items: await searchSource(source, query) }))
      );
      if (rid !== runIdRef.current) return;
      const nextItems: Record<string, VideoItem[]> = {};
      const nextErrors: Record<string, string> = {};
      settled.forEach((result, index) => {
        const sid = list[index].id;
        if (result.status === 'fulfilled') nextItems[sid] = result.value.items;
        else nextErrors[sid] = result.reason instanceof Error ? result.reason.message : String(result.reason);
      });
      setBySource(nextItems);
      setErrors(nextErrors);
      setLoading(false);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, sourcesKey, reloadTick]);

  const merged = useMemo(() => {
    const ordered = [
      ...enabledSources.filter((s) => s.id === activeSource.id),
      ...enabledSources.filter((s) => s.id !== activeSource.id),
    ];
    const seen = new Set<string>();
    const out: VideoItem[] = [];
    for (const source of ordered) {
      for (const item of bySource[source.id] || []) {
        const key = `${item.name.toLowerCase()}|${item.year || ''}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(item);
      }
    }
    return out;
  }, [bySource, enabledSources, activeSource.id]);

  const visibleItems = filter === 'all' ? merged : bySource[filter] || [];

  /* 结果出来后按展示顺序预取前 30 张封面 */
  useEffect(() => {
    if (loading || visibleItems.length === 0) return;
    prefetchImages(visibleItems.slice(0, 30).map((item) => item.pic));
  }, [visibleItems, loading, prefetchImages]);

  const errorKeys = Object.keys(errors);
  const allFailed = !loading && enabledSources.length > 0 && errorKeys.length === enabledSources.length;
  const personMatchCount = useMemo(
    () =>
      merged.filter((item) => {
        const kind = matchKind(item, query);
        return kind === 'actor' || kind === 'director';
      }).length,
    [merged, query]
  );

  /** 演员 / 导演命中时在卡片上标注命中原因，片名命中不额外标注 */
  const matchLabelFor = (item: VideoItem): string | undefined => {
    const kind = matchKind(item, query);
    if (kind === 'actor') {
      const who = matchedPerson(item.actor, query);
      return who ? `主演 · ${who}` : '演员匹配';
    }
    if (kind === 'director') {
      const who = matchedPerson(item.director, query);
      return who ? `导演 · ${who}` : '导演匹配';
    }
    return undefined;
  };

  const retry = () => setReloadTick((t) => t + 1);

  const keywordChips = (
    <div className="keyword-chips">
      {HOT_KEYWORDS.map((kw) => (
        <button key={kw} type="button" className="keyword-chip" onClick={() => onSearch(kw)}>
          {kw}
        </button>
      ))}
    </div>
  );

  const renderBody = () => {
    if (loading) {
      return <GridSkeleton count={10} />;
    }

    if (filter === 'all') {
      if (allFailed || (merged.length === 0 && errorKeys.length === enabledSources.length && enabledSources.length > 0)) {
        return (
          <EmptyState
            icon={WifiOff}
            title="所有数据源请求失败"
            description={errors[errorKeys[0]] || '请检查网络连接后重试。'}
            action={
              <button type="button" className="btn btn-primary" onClick={retry}>
                <RefreshCw size={16} />
                重新搜索
              </button>
            }
          />
        );
      }
      if (merged.length === 0) {
        return (
          <EmptyState
            icon={SearchX}
            title={`没有找到与「${query}」相关的影片`}
            description="换个关键词试试，支持片名、演员、导演（如「刘亦菲」「张艺谋」），或看看这些热门搜索。"
            action={keywordChips}
          />
        );
      }
      return (
        <div className="poster-grid">
          {merged.map((item) => {
            const source = sourceById.get(item.sourceId);
            return (
              <PosterCard
                key={`${item.sourceId}-${item.id}`}
                item={item}
                onOpen={onOpenDetail}
                showSource
                sourceName={source?.name}
                sourceColor={source?.color}
                matchLabel={matchLabelFor(item)}
              />
            );
          })}
        </div>
      );
    }

    if (errors[filter]) {
      return (
        <EmptyState
          icon={WifiOff}
          title="该数据源请求失败"
          description={errors[filter]}
          action={
            <button type="button" className="btn btn-primary" onClick={retry}>
              <RefreshCw size={16} />
              重试
            </button>
          }
        />
      );
    }
    if (visibleItems.length === 0) {
      return (
        <EmptyState
          icon={SearchX}
          title="该数据源没有找到相关影片"
          description="可以切换到「全部结果」查看其他数据源的匹配内容。"
          action={
            <button type="button" className="btn btn-ghost" onClick={() => setFilter('all')}>
              查看全部结果
            </button>
          }
        />
      );
    }
    const source = sourceById.get(filter);
    return (
      <div className="poster-grid">
        {visibleItems.map((item) => (
          <PosterCard
            key={`${item.sourceId}-${item.id}`}
            item={item}
            onOpen={onOpenDetail}
            showSource
            sourceName={source?.name}
            sourceColor={source?.color}
            matchLabel={matchLabelFor(item)}
          />
        ))}
      </div>
    );
  };

  return (
    <div className="view search-view">
      <div className="page-head search-head">
        <div>
          <span className="eyebrow">SEARCH</span>
          <h1>
            <span className="search-quote">“</span>
            {query}
            <span className="search-quote">”</span> 的搜索结果
          </h1>
          <p>
            {loading
              ? `正在聚合搜索 ${enabledSources.length} 个数据源（支持片名 / 演员 / 导演）…`
              : `已聚合 ${enabledSources.length} 个数据源，共找到 ${merged.length} 部相关影片${
                  personMatchCount > 0 ? `，其中 ${personMatchCount} 部为演员 / 导演命中` : ''
                }`}
          </p>
        </div>
      </div>

      {searchHistory.length > 0 ? (
        <div className="search-history">
          <span className="search-history-label">
            <History size={14} />
            最近搜索
          </span>
          <div className="keyword-chips">
            {searchHistory.slice(0, 10).map((kw) => (
              <button
                key={kw}
                type="button"
                className={`keyword-chip ${kw === query ? 'is-current' : ''}`}
                onClick={() => {
                  if (kw !== query) onSearch(kw);
                }}
              >
                {kw}
              </button>
            ))}
          </div>
          <button type="button" className="search-history-clear" onClick={clearSearchHistory} title="清空搜索记录">
            <Trash2 size={14} />
            清空
          </button>
        </div>
      ) : null}

      <div className="search-tabs">
        <button
          type="button"
          className={`search-tab ${filter === 'all' ? 'is-active' : ''}`}
          onClick={() => setFilter('all')}
        >
          全部结果
          <em>{loading ? '…' : merged.length}</em>
        </button>
        {enabledSources.map((source) => {
          const hasError = Boolean(errors[source.id]);
          return (
            <button
              key={source.id}
              type="button"
              className={`search-tab ${filter === source.id ? 'is-active' : ''} ${hasError ? 'has-error' : ''}`}
              onClick={() => setFilter(source.id)}
            >
              <i style={{ background: source.color }} />
              {source.name}
              <em>{loading ? '…' : hasError ? '失败' : (bySource[source.id]?.length ?? 0)}</em>
            </button>
          );
        })}
        {!loading && errorKeys.length > 0 && filter === 'all' && merged.length > 0 ? (
          <span className="search-error-note">
            <AlertTriangle size={13} />
            {errorKeys.length} 个源请求失败
          </span>
        ) : null}
      </div>

      {renderBody()}
    </div>
  );
}
