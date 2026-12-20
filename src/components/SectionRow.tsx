import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { VideoItem } from '../types';
import { PosterCard } from './PosterCard';
import { SectionHeader } from './SectionHeader';
import type { ReactNode } from 'react';

interface SectionRowProps {
  title: string;
  subtitle?: string;
  items: VideoItem[];
  onOpen: (item: VideoItem) => void;
  showSource?: boolean;
  sourceName?: string;
  sourceColor?: string;
  getProgress?: (item: VideoItem) => number | undefined;
  onMore?: () => void;
  moreLabel?: string;
  icon?: ReactNode;
}

export function SectionRow({
  title,
  subtitle,
  items,
  onOpen,
  showSource,
  sourceName,
  sourceColor,
  getProgress,
  onMore,
  moreLabel,
  icon,
}: SectionRowProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  const updateArrows = useCallback(() => {
    const el = trackRef.current;
    if (!el) return;
    setCanLeft(el.scrollLeft > 8);
    setCanRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 8);
  }, []);

  useEffect(() => {
    updateArrows();
    const el = trackRef.current;
    if (!el) return;
    el.addEventListener('scroll', updateArrows, { passive: true });
    const observer = new ResizeObserver(updateArrows);
    observer.observe(el);
    return () => {
      el.removeEventListener('scroll', updateArrows);
      observer.disconnect();
    };
  }, [updateArrows, items.length]);

  const scrollByPage = (dir: 1 | -1) => {
    const el = trackRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(320, el.clientWidth * 0.82), behavior: 'smooth' });
  };

  if (items.length === 0) return null;

  return (
    <section className="section-row">
      <SectionHeader title={title} subtitle={subtitle} onMore={onMore} moreLabel={moreLabel} icon={icon} />
      <div className="row-shell">
        {canLeft ? (
          <button type="button" className="row-arrow row-arrow-left" onClick={() => scrollByPage(-1)} aria-label="向左滚动">
            <ChevronLeft size={22} />
          </button>
        ) : null}
        <div className="row-track" ref={trackRef}>
          {items.map((item) => (
            <div className="row-cell" key={`${item.sourceId}-${item.id}`}>
              <PosterCard
                item={item}
                onOpen={onOpen}
                showSource={showSource}
                sourceName={sourceName}
                sourceColor={sourceColor}
                progress={getProgress ? getProgress(item) : undefined}
              />
            </div>
          ))}
        </div>
        {canRight ? (
          <button type="button" className="row-arrow row-arrow-right" onClick={() => scrollByPage(1)} aria-label="向右滚动">
            <ChevronRight size={22} />
          </button>
        ) : null}
      </div>
    </section>
  );
}
