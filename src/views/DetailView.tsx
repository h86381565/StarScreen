import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, Heart, Play, RefreshCw, Star, WifiOff } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { fetchDetail, fetchRelated, getDefaultLineIndex } from '../services/api';
import type { PlaybackSession, VideoItem } from '../types';
import { formatTime } from '../utils/format';
import { EmptyState } from '../components/EmptyState';
import { PosterImage } from '../components/PosterImage';
import { SectionRow } from '../components/SectionRow';

interface DetailViewProps {
  sourceId: string;
  vodId: string;
  preview?: VideoItem;
  onBack: () => void;
  onPlay: (session: PlaybackSession) => void;
  onOpenDetail: (item: VideoItem) => void;
  onSearch: (keyword: string) => void;
}

const EPISODE_PREVIEW_COUNT = 60;
const PEOPLE_PREVIEW_COUNT = 10;

export function DetailView({ sourceId, vodId, preview, onBack, onPlay, onOpenDetail, onSearch }: DetailViewProps) {
  const { sources, activeSource, history, isFavorite, toggleFavorite, settings, toast, proxyUrl } = useApp();
  const source = useMemo(() => sources.find((s) => s.id === sourceId), [sources, sourceId]);
  const sourceApi = source?.api || '';
  const sourceName = source ? source.name : '未知数据源';
  const sourceColor = source?.color || '#ff7a45';

  const [detail, setDetail] = useState<VideoItem | null>(
    preview && preview.id === vodId && preview.sourceId === sourceId ? preview : null
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [lineIndex, setLineIndex] = useState(0);
  const [descExpanded, setDescExpanded] = useState(false);
  const [showAllEps, setShowAllEps] = useState(false);
  const [showAllPeople, setShowAllPeople] = useState(false);
  const [related, setRelated] = useState<VideoItem[]>([]);
  const [reloadTick, setReloadTick] = useState(0);
  /** 首集预热探测到片源失效（如 404）时，在详情页直接提示并引导搜索其他资源 */
  const [warmFailed, setWarmFailed] = useState(false);

  const hist = useMemo(
    () => history.find((h) => h.sourceId === sourceId && h.vodId === vodId),
    [history, sourceId, vodId]
  );
  const histRef = useRef(hist);
  histRef.current = hist;

  const previewMatches = Boolean(preview && preview.id === vodId && preview.sourceId === sourceId);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    setRelated([]);
    setDescExpanded(false);
    setShowAllEps(false);
    setShowAllPeople(false);
    setLineIndex(0);
    setDetail(previewMatches && preview ? preview : null);

    if (!source) {
      setError('该影片所属的数据源已被删除或停用');
      setLoading(false);
      return;
    }

    (async () => {
      try {
        const item = await fetchDetail(source, vodId);
        if (cancelled) return;
        setDetail(item);
        const h = histRef.current;
        const histLine = h ? item.lines[h.lineIndex] : undefined;
        const useHistLine = Boolean(h && histLine && histLine.playable);
        setLineIndex(useHistLine && h ? h.lineIndex : getDefaultLineIndex(item.lines));
        if (h && h.episodeIndex >= EPISODE_PREVIEW_COUNT) setShowAllEps(true);
        setLoading(false);
        fetchRelated(source, item.typeId, item.id)
          .then((list) => {
            if (!cancelled) setRelated(list);
          })
          .catch(() => undefined);
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : '详情加载失败');
        setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceId, vodId, sourceApi, reloadTick]);

  const safeLineIndex = detail && detail.lines[lineIndex] ? lineIndex : 0;
  const activeLine = detail?.lines[safeLineIndex];
  const favorite = detail ? isFavorite(detail.sourceId, detail.id) : false;

  /* 起播预热：详情页停留时就用本地代理拉一次首集 m3u8，
     提前完成 DNS / TLS 握手并写入播放列表短缓存，点击播放后首帧更快。 */
  const warmTarget = useMemo(() => {
    if (!detail || !settings.proxyEnabled) return '';
    const line = detail.lines[safeLineIndex];
    const ep = line && line.playable ? line.episodes[0] : undefined;
    return ep ? ep.url : '';
  }, [detail, safeLineIndex, settings.proxyEnabled]);

  useEffect(() => {
    setWarmFailed(false);
    if (!warmTarget) return;
    const url = proxyUrl(warmTarget, '');
    if (url === warmTarget) return;
    const ctrl = new AbortController();
    fetch(url, { signal: ctrl.signal })
      .then((res) => {
        if (!res.ok) {
          setWarmFailed(true);
          return null;
        }
        return res.arrayBuffer();
      })
      .catch(() => undefined);
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [warmTarget, proxyUrl]);

  const resumeAvailable = Boolean(
    hist &&
      hist.progress > 5 &&
      !hist.completed &&
      detail &&
      detail.lines[hist.lineIndex]?.playable &&
      detail.lines[hist.lineIndex]?.episodes[hist.episodeIndex]
  );

  // 详情接口尚未返回时（preview 来自列表，不含播放地址），禁用播放按钮，避免误点后提示“暂无播放地址”
  const linesLoading = Boolean(detail && loading && detail.lines.length === 0 && !error);
  let playLabel = linesLoading ? '正在加载播放地址…' : '立即播放';
  if (resumeAvailable && hist) playLabel = `继续观看 · ${hist.episodeName} ${formatTime(hist.progress)}`;
  else if (hist && hist.completed) playLabel = '重新播放';

  const handleMainPlay = () => {
    if (!detail) return;
    if (detail.lines.length === 0) {
      toast('该影片暂无可用播放地址', 'warning');
      return;
    }
    if (resumeAvailable && hist) {
      onPlay({
        item: detail,
        lineIndex: hist.lineIndex,
        episodeIndex: hist.episodeIndex,
        startTime: settings.rememberProgress ? hist.progress : undefined,
      });
      return;
    }
    const current = detail.lines[safeLineIndex];
    if (current && current.playable) {
      onPlay({ item: detail, lineIndex: safeLineIndex, episodeIndex: 0 });
      return;
    }
    const playableIndex = detail.lines.findIndex((line) => line.playable);
    if (playableIndex >= 0) {
      onPlay({ item: detail, lineIndex: playableIndex, episodeIndex: 0 });
      return;
    }
    toast('该影片暂无可直接播放的线路，请尝试切换其他数据源', 'warning');
  };

  const handleEpisodeClick = (index: number) => {
    if (!detail) return;
    const line = detail.lines[safeLineIndex];
    if (!line || !line.playable) {
      toast('该线路为网页分享地址，请切换带「直连」标记的线路', 'warning');
      return;
    }
    const resume =
      hist &&
      hist.lineIndex === safeLineIndex &&
      hist.episodeIndex === index &&
      settings.rememberProgress &&
      !hist.completed &&
      hist.progress > 5
        ? hist.progress
        : undefined;
    onPlay({ item: detail, lineIndex: safeLineIndex, episodeIndex: index, startTime: resume });
  };

  const backButton = (
    <button type="button" className="detail-back" onClick={onBack}>
      <ArrowLeft size={16} />
      返回
    </button>
  );

  if (loading && !detail) {
    return (
      <div className="view detail-view">
        <div className="detail-backdrop">
          {preview?.pic ? <PosterImage src={preview.pic} alt="" /> : null}
          <div className="detail-backdrop-fade" />
        </div>
        <div className="detail-wrap">
          {backButton}
          <div className="detail-hero">
            <div className="skeleton detail-poster-skeleton" />
            <div className="detail-info detail-info-skeleton">
              <div className="skeleton skeleton-line" style={{ width: '42%', height: 34 }} />
              <div className="skeleton skeleton-line" style={{ width: '62%' }} />
              <div className="skeleton skeleton-line" style={{ width: '88%' }} />
              <div className="skeleton skeleton-line" style={{ width: '76%' }} />
              <div className="skeleton skeleton-line" style={{ width: '54%', height: 44, marginTop: 12 }} />
              <div className="loading-hint">正在加载影片详情…</div>
            </div>
          </div>
          <div className="skeleton playlist-skeleton" />
        </div>
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="view detail-view">
        <div className="detail-wrap">
          {backButton}
          <EmptyState
            icon={WifiOff}
            title="影片详情加载失败"
            description={error || '未找到该影片的详情数据'}
            action={
              <button type="button" className="btn btn-primary" onClick={() => setReloadTick((t) => t + 1)}>
                <RefreshCw size={16} />
                重新加载
              </button>
            }
          />
        </div>
      </div>
    );
  }

  const facts: Array<{ label: string; value: string; people?: boolean }> = [];
  if (detail.director) facts.push({ label: '导演', value: detail.director, people: true });
  if (detail.actor) facts.push({ label: '主演', value: detail.actor, people: true });
  facts.push({ label: '类型', value: detail.classText || detail.typeName || '影视' });
  if (detail.area) facts.push({ label: '地区', value: detail.area });
  if (detail.lang) facts.push({ label: '语言', value: detail.lang });
  if (detail.time) facts.push({ label: '更新', value: detail.time });

  const activeEpIndex = hist && hist.lineIndex === safeLineIndex ? hist.episodeIndex : -1;
  const episodes = activeLine?.episodes || [];
  const visibleEpisodes = showAllEps ? episodes : episodes.slice(0, EPISODE_PREVIEW_COUNT);
  const hasPlayableLine = detail.lines.some((line) => line.playable);

  return (
    <div className="view detail-view">
      <div className="detail-backdrop">
        <PosterImage src={detail.pic} alt="" />
        <div className="detail-backdrop-fade" />
      </div>

      <div className="detail-wrap">
        {backButton}

        <div className="detail-hero">
          <div className="detail-poster">
            <PosterImage src={detail.pic} alt={detail.name} />
            {detail.score ? (
              <span className="detail-poster-score">
                <Star size={13} fill="currentColor" strokeWidth={0} />
                {detail.score}
              </span>
            ) : null}
            {detail.remarks ? <span className="detail-poster-remarks">{detail.remarks}</span> : null}
          </div>

          <div className="detail-info">
            <div className="detail-title-row">
              <h1>{detail.name}</h1>
            </div>

            <div className="detail-meta">
              {detail.score ? <span className="detail-score">{detail.score} 分</span> : null}
              {detail.year ? <span>{detail.year}</span> : null}
              {detail.area ? <span>{detail.area}</span> : null}
              {detail.typeName ? <span>{detail.typeName}</span> : null}
              {detail.remarks ? <span className="detail-remarks-chip">{detail.remarks}</span> : null}
              <span className="detail-source-chip">
                <i style={{ background: sourceColor }} />
                {sourceName}
              </span>
            </div>

            <div className="detail-facts">
              {facts.map((fact) => (
                <div className="detail-fact" key={fact.label}>
                  <span>{fact.label}</span>
                  {fact.people ? (
                    (() => {
                      const people = fact.value
                        .split(/[,，、/|]+/)
                        .map((person) => person.trim())
                        .filter(Boolean);
                      const visiblePeople = showAllPeople ? people : people.slice(0, PEOPLE_PREVIEW_COUNT);
                      return (
                        <div className="detail-fact-people" title={fact.value}>
                          {visiblePeople.map((person, idx) => (
                            <button
                              key={`${person}-${idx}`}
                              type="button"
                              className="detail-person"
                              title={`搜索「${person}」的相关作品`}
                              onClick={() => onSearch(person)}
                            >
                              {person}
                            </button>
                          ))}
                          {people.length > PEOPLE_PREVIEW_COUNT ? (
                            <button
                              type="button"
                              className="detail-person-more"
                              onClick={() => setShowAllPeople((v) => !v)}
                            >
                              {showAllPeople ? '收起' : `展开全部 ${people.length} 人`}
                            </button>
                          ) : null}
                        </div>
                      );
                    })()
                  ) : (
                    <p title={fact.value}>{fact.value}</p>
                  )}
                </div>
              ))}
            </div>

            <div className={`detail-desc-wrap ${descExpanded ? 'is-expanded' : ''}`}>
              <p className="detail-desc">{detail.content || '暂无剧情简介'}</p>
              {!descExpanded && (detail.content || '').length > 120 ? <div className="detail-desc-mask" /> : null}
            </div>
            {(detail.content || '').length > 120 ? (
              <button type="button" className="detail-desc-toggle" onClick={() => setDescExpanded((v) => !v)}>
                {descExpanded ? '收起简介' : '展开全部简介'}
              </button>
            ) : null}

            <div className="detail-actions">
              <button type="button" className="btn btn-primary btn-lg" onClick={handleMainPlay} disabled={linesLoading}>
                <Play size={18} fill="currentColor" strokeWidth={0} />
                {playLabel}
              </button>
              <button
                type="button"
                className={`btn btn-glass btn-lg ${favorite ? 'is-fav' : ''}`}
                onClick={() => toggleFavorite(detail)}
              >
                <Heart size={18} fill={favorite ? 'currentColor' : 'none'} />
                {favorite ? '已收藏' : '收藏'}
              </button>
              <span className="detail-source-type">
                {source?.builtin ? '内置数据源' : '自定义数据源'}
                {detail.hits > 0 ? ` · ${detail.hits} 次点播` : ''}
              </span>
            </div>

            {warmFailed && !error ? (
              <div className="detail-error-banner detail-source-dead">
                <AlertTriangle size={15} />
                <span>当前线路的片源地址无法访问（源站可能已删除该片），建议搜索同名影片切换其他数据源</span>
                <button type="button" onClick={() => onSearch(detail.name)}>
                  搜索其他资源
                </button>
              </div>
            ) : null}

            {error ? (
              <div className="detail-error-banner">
                <AlertTriangle size={15} />
                <span>详情刷新失败：{error}</span>
                <button type="button" onClick={() => setReloadTick((t) => t + 1)}>
                  重试
                </button>
              </div>
            ) : null}
          </div>
        </div>

        <section className="playlist-panel">
          <div className="playlist-head">
            <div className="playlist-title">
              <h2>选集播放</h2>
              <p>
                {activeLine
                  ? activeLine.playable
                    ? `${activeLine.name} · 共 ${activeLine.episodes.length} 集`
                    : `${activeLine.name} · 暂不支持直接播放`
                  : '暂无播放线路'}
              </p>
            </div>
            {detail.lines.length > 0 ? (
              <div className="line-tabs" role="tablist" aria-label="播放线路">
                {detail.lines.map((line, index) => (
                  <button
                    key={`${line.rawName}-${index}`}
                    type="button"
                    role="tab"
                    aria-selected={index === safeLineIndex}
                    disabled={!line.playable}
                    className={`line-tab ${index === safeLineIndex ? 'is-active' : ''} ${
                      !line.playable ? 'is-disabled' : ''
                    }`}
                    onClick={() => {
                      setLineIndex(index);
                      setShowAllEps(false);
                    }}
                    title={
                      line.playable
                        ? `线路标识：${line.rawName || line.name}`
                        : '该线路为网页分享地址，暂不支持直接播放'
                    }
                  >
                    {line.name}
                    <em className={line.playable ? '' : 'is-web'}>{line.playable ? '直连' : '网页'}</em>
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          {detail.lines.length === 0 ? (
            <div className="playlist-empty">该影片暂未提供播放地址，请稍后再试或切换其他数据源。</div>
          ) : !activeLine?.playable ? (
            <div className="playlist-warning">
              <AlertTriangle size={16} />
              <span>
                {hasPlayableLine
                  ? '当前选中的线路为网页分享地址，请在上方切换到带「直连」标记的线路。'
                  : '该影片的线路均为网页分享地址，暂不支持直接播放，建议切换其他数据源。'}
              </span>
            </div>
          ) : (
            <>
              <div className="episode-grid">
                {visibleEpisodes.map((episode, index) => {
                  const current = index === activeEpIndex;
                  return (
                    <button
                      key={`${episode.url}-${index}`}
                      type="button"
                      className={`episode-btn ${current ? 'is-current' : ''}`}
                      onClick={() => handleEpisodeClick(index)}
                      title={episode.name}
                    >
                      <span>{episode.name}</span>
                      {current ? <i className="ep-playing-dot" /> : null}
                    </button>
                  );
                })}
              </div>
              {episodes.length > EPISODE_PREVIEW_COUNT ? (
                <div className="episode-more-wrap">
                  <button type="button" className="btn btn-ghost" onClick={() => setShowAllEps((v) => !v)}>
                    {showAllEps ? '收起剧集' : `展开全部 ${episodes.length} 集`}
                  </button>
                </div>
              ) : null}
            </>
          )}
        </section>

        {related.length > 0 ? (
          <div className="detail-related">
            <SectionRow title="相似推荐" subtitle="根据影片类型为你推荐" items={related} onOpen={onOpenDetail} />
          </div>
        ) : null}
      </div>
    </div>
  );
}
