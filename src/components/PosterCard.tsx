import { Play } from 'lucide-react';
import type { VideoItem } from '../types';
import { PosterImage } from './PosterImage';

interface PosterCardProps {
  item: VideoItem;
  onOpen: (item: VideoItem) => void;
  showSource?: boolean;
  sourceName?: string;
  sourceColor?: string;
  progress?: number;
  subtitle?: string;
  compact?: boolean;
  /** 搜索命中标记，例如「主演 · 刘亦菲」 */
  matchLabel?: string;
}

export function PosterCard({
  item,
  onOpen,
  showSource = false,
  sourceName,
  sourceColor,
  progress,
  subtitle,
  compact = false,
  matchLabel,
}: PosterCardProps) {
  const meta = subtitle || [item.typeName, item.year].filter(Boolean).join(' · ') || item.remarks || '影视';
  const progressPct = progress !== undefined && progress > 0 ? Math.min(100, Math.max(2, progress * 100)) : 0;

  return (
    <button
      type="button"
      className={`poster-card ${compact ? 'poster-card-compact' : ''}`}
      onClick={() => onOpen(item)}
      title={item.name}
    >
      <div className="poster-frame">
        <PosterImage src={item.pic} alt={item.name} />
        <div className="poster-gradient" />

        <div className="poster-top">
          {showSource && sourceName ? (
            <span className="poster-source" style={{ borderColor: `${sourceColor || '#ff7a45'}55` }}>
              <i style={{ background: sourceColor || '#ff7a45' }} />
              {sourceName}
            </span>
          ) : item.score ? (
            <span className="poster-score">{item.score}</span>
          ) : null}
          {showSource && item.score ? <span className="poster-score poster-score-sm">{item.score}</span> : null}
        </div>

        {item.remarks ? <span className="poster-remarks">{item.remarks}</span> : null}

        <span className="poster-play">
          <Play size={20} fill="currentColor" strokeWidth={0} />
        </span>

        {progressPct > 0 ? (
          <div className="poster-progress" aria-hidden="true">
            <i style={{ width: `${progressPct}%` }} />
          </div>
        ) : null}
      </div>
      <div className="poster-name">{item.name}</div>
      <div className="poster-meta">{meta}</div>
      {matchLabel ? <span className="poster-match">{matchLabel}</span> : null}
    </button>
  );
}
