import { Heart, Trash2 } from 'lucide-react';
import { useMemo } from 'react';
import { useApp } from '../context/AppContext';
import type { FavoriteItem, VideoItem } from '../types';
import { EmptyState } from '../components/EmptyState';
import { PosterCard } from '../components/PosterCard';

interface FavoritesViewProps {
  onOpenDetail: (item: VideoItem) => void;
  onGoHome: () => void;
}

function toVideoItem(fav: FavoriteItem): VideoItem {
  return {
    id: fav.vodId,
    sourceId: fav.sourceId,
    name: fav.name,
    pic: fav.pic,
    remarks: fav.remarks,
    typeName: fav.typeName,
    typeId: '',
    typeId1: '',
    year: fav.year,
    area: '',
    lang: '',
    score: fav.score,
    time: '',
    hits: 0,
    actor: '',
    director: '',
    content: '',
    blurb: '',
    classText: '',
    playFrom: '',
    playUrl: '',
    lines: [],
  };
}

export function FavoritesView({ onOpenDetail, onGoHome }: FavoritesViewProps) {
  const { favorites, removeFavorite, sources } = useApp();
  const sourceById = useMemo(() => new Map(sources.map((s) => [s.id, s])), [sources]);

  return (
    <div className="view favorites-view">
      <div className="page-head">
        <div>
          <span className="eyebrow">LIBRARY</span>
          <h1>我的收藏</h1>
          <p>{favorites.length > 0 ? `共收藏 ${favorites.length} 部影片，随时回来继续观看` : '收藏喜欢的影片，打造专属片单'}</p>
        </div>
      </div>

      {favorites.length === 0 ? (
        <EmptyState
          icon={Heart}
          title="还没有收藏任何影片"
          description="在影片详情页点击「收藏」，喜欢的内容会出现在这里。"
          action={
            <button type="button" className="btn btn-primary" onClick={onGoHome}>
              去发现好片
            </button>
          }
        />
      ) : (
        <div className="poster-grid">
          {favorites.map((fav) => {
            const source = sourceById.get(fav.sourceId);
            return (
              <div className="poster-cell" key={fav.key}>
                <PosterCard
                  item={toVideoItem(fav)}
                  onOpen={onOpenDetail}
                  showSource
                  sourceName={source?.name}
                  sourceColor={source?.color}
                />
                <button
                  type="button"
                  className="poster-remove"
                  title="取消收藏"
                  onClick={() => removeFavorite(fav.key)}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
