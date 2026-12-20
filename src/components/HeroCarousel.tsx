import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Info, Play, Star } from 'lucide-react';
import type { VideoItem } from '../types';
import { useApp } from '../context/AppContext';
import { truncate } from '../utils/format';
import { PosterImage } from './PosterImage';

interface HeroCarouselProps {
  items: VideoItem[];
  onPlay: (item: VideoItem) => void;
  onOpenDetail: (item: VideoItem) => void;
}

const AUTO_MS = 7000;

export function HeroCarousel({ items, onPlay, onOpenDetail }: HeroCarouselProps) {
  const { imageUrl } = useApp();
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  /** 轮播背景只加载当前与下一张，避免首屏同时拉 5 张大图 */
  const [loadedBackdrops, setLoadedBackdrops] = useState<Set<number>>(() => new Set([0, 1]));

  const count = items.length;
  const current = items[Math.min(index, Math.max(0, count - 1))];

  useEffect(() => {
    setIndex(0);
    setLoadedBackdrops(new Set([0, 1]));
  }, [items]);

  useEffect(() => {
    if (count <= 0) return;
    const cur = index % count;
    const next = (index + 1) % count;
    setLoadedBackdrops((prev) => {
      if (prev.has(cur) && prev.has(next)) return prev;
      const merged = new Set(prev);
      merged.add(cur);
      merged.add(next);
      return merged;
    });
  }, [index, count]);

  useEffect(() => {
    if (count <= 1 || paused) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      setIndex((prev) => (prev + 1) % count);
    }, AUTO_MS);
    return () => window.clearInterval(timer);
  }, [count, paused, index]);

  const metaTags = useMemo(() => {
    if (!current) return [];
    const tags: string[] = [];
    if (current.year) tags.push(current.year);
    if (current.area) tags.push(current.area);
    if (current.typeName) tags.push(current.typeName);
    if (current.lang) tags.push(current.lang);
    return tags;
  }, [current]);

  if (!current) return null;

  const go = (delta: number) => {
    setIndex((prev) => (prev + delta + count) % count);
  };

  return (
    <section
      className={`hero ${paused ? 'is-paused' : ''}`}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      aria-roledescription="carousel"
    >
      <div className="hero-backdrops">
        {items.map((item, i) => (
          <div key={`${item.sourceId}-${item.id}`} className={`hero-backdrop ${i === index ? 'is-active' : ''}`}>
            {loadedBackdrops.has(i) ? <PosterImage src={item.pic} alt="" /> : null}
          </div>
        ))}
        <div className="hero-vignette" />
      </div>

      <div className="hero-body" key={`${current.sourceId}-${current.id}`}>
        <div className="hero-copy">
          <div className="hero-kicker">
            <span className="hero-kicker-badge">TOP {index + 1}</span>
            <span>本周编辑精选</span>
          </div>
          <h1 className="hero-title">{current.name}</h1>
          <div className="hero-meta">
            {current.score ? (
              <span className="hero-score">
                <Star size={14} fill="currentColor" strokeWidth={0} />
                {current.score}
              </span>
            ) : null}
            {metaTags.map((tag) => (
              <span key={tag} className="hero-meta-item">
                {tag}
              </span>
            ))}
            {current.remarks ? <span className="hero-remarks">{current.remarks}</span> : null}
          </div>

          <p className="hero-desc">
            {truncate(
              current.content || current.blurb || '精彩内容正在热播，点击立即播放，开启沉浸式观影体验。',
              150
            )}
          </p>
          {current.actor ? <p className="hero-actors">主演：{truncate(current.actor, 46)}</p> : null}

          <div className="hero-actions">
            <button type="button" className="btn btn-primary btn-lg" onClick={() => onPlay(current)}>
              <Play size={18} fill="currentColor" strokeWidth={0} />
              立即播放
            </button>
            <button type="button" className="btn btn-glass btn-lg" onClick={() => onOpenDetail(current)}>
              <Info size={18} />
              查看详情
            </button>
          </div>
        </div>

        <div className="hero-side">
          <div className="hero-poster-card">
            <PosterImage src={current.pic} alt={current.name} />
            {current.score ? (
              <span className="hero-poster-score">
                <Star size={12} fill="currentColor" strokeWidth={0} />
                {current.score}
              </span>
            ) : null}
            {current.remarks ? <span className="hero-poster-remarks">{current.remarks}</span> : null}
          </div>
          <span className="hero-poster-glow" style={{ backgroundImage: `url("${imageUrl(current.pic)}")` }} aria-hidden="true" />
        </div>
      </div>

      {count > 1 ? (
        <>
          <button type="button" className="hero-arrow hero-arrow-left" onClick={() => go(-1)} aria-label="上一部">
            <ChevronLeft size={22} />
          </button>
          <button type="button" className="hero-arrow hero-arrow-right" onClick={() => go(1)} aria-label="下一部">
            <ChevronRight size={22} />
          </button>
          <div className="hero-indicators">
            {items.map((item, i) => (
              <button
                key={`${item.sourceId}-${item.id}`}
                type="button"
                className={`hero-dot ${i === index ? 'is-active' : ''}`}
                onClick={() => setIndex(i)}
                aria-label={`切换到第 ${i + 1} 部：${item.name}`}
              >
                <i className="hero-dot-fill" />
              </button>
            ))}
          </div>
        </>
      ) : null}
    </section>
  );
}
