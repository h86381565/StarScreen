import { useState } from 'react';
import { History, Loader2, Play, RotateCcw, Trash2 } from 'lucide-react';
import { useApp } from '../context/AppContext';
import type { HistoryItem } from '../types';
import { clamp, formatDateLabel, formatTime } from '../utils/format';
import { EmptyState } from '../components/EmptyState';
import { PosterImage } from '../components/PosterImage';

interface HistoryViewProps {
  onPlay: (item: HistoryItem) => void;
  onGoHome: () => void;
  loadingKey: string | null;
}

export function HistoryView({ onPlay, onGoHome, loadingKey }: HistoryViewProps) {
  const { history, removeHistory, clearHistory, sources } = useApp();
  const [confirmClear, setConfirmClear] = useState(false);

  const sourceById = new Map(sources.map((s) => [s.id, s]));

  return (
    <div className="view history-view">
      <div className="page-head">
        <div>
          <span className="eyebrow">LIBRARY</span>
          <h1>播放记录</h1>
          <p>{history.length > 0 ? `最近观看的 ${history.length} 条记录，自动记忆上次播放进度` : '看过的影片会自动出现在这里'}</p>
        </div>
        {history.length > 0 ? (
          <div className="page-head-actions">
            {confirmClear ? (
              <>
                <span className="confirm-text">确认清空全部记录？</span>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() => {
                    clearHistory();
                    setConfirmClear(false);
                  }}
                >
                  确认清空
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirmClear(false)}>
                  取消
                </button>
              </>
            ) : (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirmClear(true)}>
                <Trash2 size={15} />
                清空记录
              </button>
            )}
          </div>
        ) : null}
      </div>

      {history.length === 0 ? (
        <EmptyState
          icon={History}
          title="还没有播放记录"
          description="开始观看影片后，这里会自动记录播放到的剧集与时间点。"
          action={
            <button type="button" className="btn btn-primary" onClick={onGoHome}>
              去发现好片
            </button>
          }
        />
      ) : (
        <div className="history-grid">
          {history.map((entry) => {
            const source = sourceById.get(entry.sourceId);
            const pct = entry.duration > 0 ? clamp((entry.progress / entry.duration) * 100, 2, 100) : 0;
            const completed = Boolean(entry.completed) || (entry.duration > 0 && entry.progress / entry.duration >= 0.985);
            const hasProgress = entry.progress > 5;
            const isOpening = loadingKey === entry.key;
            return (
              <article className="history-card" key={entry.key}>
                <button
                  type="button"
                  className="history-main"
                  onClick={() => onPlay(entry)}
                  disabled={isOpening}
                  title={`播放 ${entry.vodName}`}
                >
                  <span className="history-thumb">
                    <PosterImage src={entry.pic} alt={entry.vodName} />
                    <span className="history-thumb-play">
                      {isOpening ? <Loader2 size={20} className="spin" /> : <Play size={20} fill="currentColor" strokeWidth={0} />}
                    </span>
                    {pct > 0 ? (
                      <span className="history-thumb-bar">
                        <i style={{ width: `${completed ? 100 : pct}%` }} />
                      </span>
                    ) : null}
                  </span>
                  <span className="history-body">
                    <span className="history-name">{entry.vodName}</span>
                    <span className="history-sub">
                      {entry.episodeName}
                      {entry.lineName ? ` · ${entry.lineName}` : ''}
                      {entry.typeName ? ` · ${entry.typeName}` : ''}
                    </span>
                    <span className="history-progress-text">
                      {completed
                        ? '已看完'
                        : hasProgress
                          ? `看到 ${formatTime(entry.progress)}${entry.duration > 0 ? ` / ${formatTime(entry.duration)}` : ''}`
                          : '刚开始观看'}
                    </span>
                    <span className="history-foot">
                      <span className="history-time">{formatDateLabel(entry.updatedAt)}</span>
                      {source ? (
                        <span className="history-source">
                          <i style={{ background: source.color }} />
                          {source.name}
                        </span>
                      ) : (
                        <span className="history-source is-missing">数据源已移除</span>
                      )}
                    </span>
                  </span>
                </button>
                <div className="history-actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => onPlay(entry)}
                    disabled={isOpening}
                  >
                    {isOpening ? (
                      <>
                        <Loader2 size={14} className="spin" />
                        正在打开…
                      </>
                    ) : completed ? (
                      <>
                        <RotateCcw size={14} />
                        重新播放
                      </>
                    ) : (
                      <>
                        <Play size={14} fill="currentColor" strokeWidth={0} />
                        {hasProgress ? '继续播放' : '开始播放'}
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    className="icon-btn icon-btn-danger"
                    title="删除这条记录"
                    onClick={() => removeHistory(entry.key)}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
