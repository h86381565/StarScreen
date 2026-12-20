import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Film, Loader2, RefreshCw, WifiOff } from 'lucide-react';
import { SECTIONS, resolveSectionCategories } from '../config/sources';
import { useApp } from '../context/AppContext';
import { fetchCategory, fetchClasses } from '../services/api';
import type { ClassItem, SectionKey, VideoItem } from '../types';
import { EmptyState } from '../components/EmptyState';
import { GridSkeleton } from '../components/Skeletons';
import { PosterCard } from '../components/PosterCard';

interface CategoryViewProps {
  section: SectionKey;
  onOpenDetail: (item: VideoItem) => void;
}

const PAGE_SIZE = 24;
const AGGREGATE_LIMIT = 8;
const MAX_API_PAGE = 80;

export function CategoryView({ section, onOpenDetail }: CategoryViewProps) {
  const def = SECTIONS[section];
  const { activeSource, history, toast, prefetchImages } = useApp();
  const [categories, setCategories] = useState<ClassItem[]>([]);
  const [selected, setSelected] = useState<string>('all');
  const [items, setItems] = useState<VideoItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [error, setError] = useState('');

  const runIdRef = useRef(0);
  const bufferRef = useRef<VideoItem[]>([]);
  const nextPageRef = useRef(2);
  const idsRef = useRef<string[]>([]);
  const seenRef = useRef<Set<string>>(new Set());
  const loadingMoreRef = useRef(false);
  const sourceRef = useRef(activeSource);
  sourceRef.current = activeSource;

  const progressMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const h of history) {
      if (h.duration > 0 && h.progress > 5) map.set(`${h.sourceId}-${h.vodId}`, Math.min(1, h.progress / h.duration));
    }
    return map;
  }, [history]);

  const loadInitial = useCallback(
    async (choice: string) => {
      const rid = ++runIdRef.current;
      const source = sourceRef.current;
      setLoading(true);
      setError('');
      setItems([]);
      setHasMore(true);
      bufferRef.current = [];
      nextPageRef.current = 2;
      seenRef.current = new Set();
      loadingMoreRef.current = false;
      setLoadingMore(false);

      try {
        let cats: ClassItem[];
        try {
          const classes = await fetchClasses(source);
          cats = resolveSectionCategories(section, classes, source.skipCategories);
        } catch {
          cats = resolveSectionCategories(section, [], source.skipCategories);
        }
        if (rid !== runIdRef.current) return;
        setCategories(cats);

        const ids = choice === 'all' ? cats.slice(0, AGGREGATE_LIMIT).map((c) => c.id) : [choice];
        idsRef.current = ids;
        const res = await fetchCategory(source, ids, 1);
        if (rid !== runIdRef.current) return;

        const fresh: VideoItem[] = [];
        for (const item of res.items) {
          if (seenRef.current.has(item.id)) continue;
          seenRef.current.add(item.id);
          fresh.push(item);
        }
        const first = fresh.slice(0, PAGE_SIZE);
        bufferRef.current = fresh.slice(PAGE_SIZE);
        setItems(first);
        setHasMore(true);
        if (res.failed > 0) toast(`部分子分类加载失败（${res.failed} 个），已展示可用内容`, 'warning');
        setLoading(false);
      } catch (err) {
        if (rid !== runIdRef.current) return;
        setError(err instanceof Error ? err.message : '分类内容加载失败');
        setLoading(false);
      }
    },
    [section, toast]
  );

  const sourceId = activeSource.id;
  const sourceApi = activeSource.api;

  /* 列表更新后按顺序预取前 36 张封面 */
  useEffect(() => {
    if (items.length === 0) return;
    prefetchImages(items.slice(0, 36).map((item) => item.pic));
  }, [items, prefetchImages]);

  useEffect(() => {
    setSelected('all');
    void loadInitial('all');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceId, sourceApi, loadInitial]);

  const handleSelect = (choice: string) => {
    if (choice === selected && !error) return;
    setSelected(choice);
    void loadInitial(choice);
  };

  const loadMore = async () => {
    if (loadingMoreRef.current) return;
    const rid = runIdRef.current;
    const source = sourceRef.current;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      let batch = bufferRef.current.slice(0, PAGE_SIZE);
      bufferRef.current = bufferRef.current.slice(batch.length);
      let reachedEnd = false;

      while (batch.length < PAGE_SIZE) {
        const page = nextPageRef.current;
        if (page > MAX_API_PAGE) {
          reachedEnd = true;
          break;
        }
        nextPageRef.current += 1;
        const res = await fetchCategory(source, idsRef.current, page);
        if (rid !== runIdRef.current) return;
        const fresh: VideoItem[] = [];
        for (const item of res.items) {
          if (seenRef.current.has(item.id)) continue;
          seenRef.current.add(item.id);
          fresh.push(item);
        }
        if (fresh.length === 0) {
          reachedEnd = true;
          break;
        }
        batch = batch.concat(fresh);
      }

      if (rid !== runIdRef.current) return;
      const toShow = batch.slice(0, PAGE_SIZE);
      const toKeep = batch.slice(PAGE_SIZE);
      if (toKeep.length > 0) bufferRef.current = toKeep.concat(bufferRef.current);
      if (toShow.length > 0) setItems((prev) => [...prev, ...toShow]);
      if (reachedEnd && toShow.length === 0 && toKeep.length === 0) {
        setHasMore(false);
        toast('已经到底啦', 'info');
      }
    } catch (err) {
      if (rid !== runIdRef.current) return;
      toast(err instanceof Error ? err.message : '加载更多失败', 'error');
    } finally {
      loadingMoreRef.current = false;
      if (rid === runIdRef.current) setLoadingMore(false);
    }
  };

  return (
    <div className="view category-view">
      <div className="page-head">
        <div>
          <span className="eyebrow">CHANNEL · {activeSource.name}</span>
          <h1>{def.title}</h1>
          <p>{def.subtitle}</p>
        </div>
        <div className="page-head-side">
          <span className="active-source-tag">
            <i style={{ background: activeSource.color }} />
            {activeSource.name}
          </span>
        </div>
      </div>

      <div className="filter-bar">
        <div className="filter-chips">
          <button type="button" className={`filter-chip ${selected === 'all' ? 'is-active' : ''}`} onClick={() => handleSelect('all')}>
            全部
          </button>
          {categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              className={`filter-chip ${selected === cat.id ? 'is-active' : ''}`}
              onClick={() => handleSelect(cat.id)}
            >
              {cat.name}
            </button>
          ))}
          {categories.length === 0 && loading ? (
            <>
              <span className="skeleton skeleton-chip" />
              <span className="skeleton skeleton-chip" />
              <span className="skeleton skeleton-chip" />
            </>
          ) : null}
        </div>
        {!loading && !error ? (
          <span className="filter-count">
            已展示 <b>{items.length}</b> 部
          </span>
        ) : null}
      </div>

      {loading ? (
        <GridSkeleton count={12} />
      ) : error ? (
        <EmptyState
          icon={WifiOff}
          title="分类内容加载失败"
          description={error}
          action={
            <button type="button" className="btn btn-primary" onClick={() => void loadInitial(selected)}>
              <RefreshCw size={16} />
              重新加载
            </button>
          }
        />
      ) : items.length === 0 ? (
        <EmptyState
          icon={Film}
          title="该分类暂无内容"
          description="换一个分类看看，或切换其他数据源。"
          action={
            <button type="button" className="btn btn-primary" onClick={() => void loadInitial(selected)}>
              <RefreshCw size={16} />
              刷新试试
            </button>
          }
        />
      ) : (
        <>
          <div className="poster-grid">
            {items.map((item) => (
              <PosterCard
                key={`${item.sourceId}-${item.id}`}
                item={item}
                onOpen={onOpenDetail}
                progress={progressMap.get(`${item.sourceId}-${item.id}`)}
              />
            ))}
          </div>
          <div className="load-more-wrap">
            {hasMore ? (
              <button type="button" className="btn btn-ghost btn-lg" onClick={() => void loadMore()} disabled={loadingMore}>
                {loadingMore ? (
                  <>
                    <Loader2 size={16} className="spin" />
                    加载中…
                  </>
                ) : (
                  <>
                    <ChevronDown size={17} />
                    加载更多
                  </>
                )}
              </button>
            ) : (
              <span className="list-end">已经到底啦 · 共 {items.length} 部</span>
            )}
          </div>
        </>
      )}
    </div>
  );
}
