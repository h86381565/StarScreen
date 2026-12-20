import { useEffect, useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Link2,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Tv2,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  BUILTIN_LIVE_CHANNELS,
  BUILTIN_LIVE_GROUP,
  LIVE_GROUP_ALL,
  liveChannelHue,
  liveMonogram,
} from '../config/liveChannels';
import { clearLiveSubscriptionCache, fetchLiveSubscription } from '../services/live';
import type { LiveChannel, LiveSubscription } from '../types';
import { EmptyState } from '../components/EmptyState';

interface LiveViewProps {
  onPlayLive: (channel: LiveChannel, channels: LiveChannel[]) => void;
}

interface SubStatus {
  loading: boolean;
  error?: string;
  channels: LiveChannel[];
}

function ChannelLogo({ channel, imageUrl }: { channel: LiveChannel; imageUrl: (url: string) => string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [channel.logo]);
  const showImage = Boolean(channel.logo) && !failed;
  return (
    <div
      className="live-card-avatar"
      style={{ '--ch-hue': liveChannelHue(channel.id) } as CSSProperties}
    >
      {showImage ? (
        <img
          src={imageUrl(channel.logo as string)}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      ) : (
        <span>{liveMonogram(channel.name)}</span>
      )}
    </div>
  );
}

export function LiveView({ onPlayLive }: LiveViewProps) {
  const { settings, updateSettings, toast, imageUrl, info } = useApp();
  const subscriptions = settings.liveSubscriptions;
  const subsKey = subscriptions.map((s) => `${s.id}|${s.url}`).join('||');

  const [subState, setSubState] = useState<Record<string, SubStatus>>({});
  const [reloadTick, setReloadTick] = useState(0);
  const [group, setGroup] = useState<string>(LIVE_GROUP_ALL);
  const [keyword, setKeyword] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [subName, setSubName] = useState('');
  const [subUrl, setSubUrl] = useState('');

  /* 拉取所有用户订阅的 M3U 列表（刷新时强制绕过缓存） */
  useEffect(() => {
    let cancelled = false;
    if (subscriptions.length === 0) {
      setSubState({});
      return;
    }
    setSubState((prev) => {
      const next: Record<string, SubStatus> = {};
      for (const sub of subscriptions) {
        next[sub.id] = prev[sub.id] ? { ...prev[sub.id], loading: true, error: undefined } : { loading: true, channels: [] };
      }
      return next;
    });
    (async () => {
      const results = await Promise.all(
        subscriptions.map(async (sub): Promise<[string, SubStatus]> => {
          try {
            const channels = await fetchLiveSubscription(sub, reloadTick > 0);
            return [sub.id, { loading: false, channels }];
          } catch (err) {
            return [sub.id, { loading: false, channels: [], error: err instanceof Error ? err.message : '加载失败' }];
          }
        })
      );
      if (cancelled) return;
      const next: Record<string, SubStatus> = {};
      for (const [id, status] of results) next[id] = status;
      setSubState(next);
      const failed = results.filter(([, status]) => Boolean(status.error));
      if (failed.length > 0) {
        toast(`${failed.length} 个直播订阅加载失败，请检查订阅地址`, 'warning');
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subsKey, reloadTick]);

  const allChannels = useMemo(() => {
    const list: LiveChannel[] = [...BUILTIN_LIVE_CHANNELS];
    const seen = new Set(list.map((c) => `${c.name}@@${c.urls[0] || ''}`));
    for (const sub of subscriptions) {
      for (const channel of subState[sub.id]?.channels || []) {
        const key = `${channel.name}@@${channel.urls[0] || ''}`;
        if (seen.has(key)) continue;
        seen.add(key);
        list.push(channel);
      }
    }
    return list;
  }, [subscriptions, subState]);

  const groups = useMemo(() => {
    const order: string[] = [];
    for (const channel of allChannels) {
      if (!order.includes(channel.group)) order.push(channel.group);
    }
    order.sort((a, b) => (a === BUILTIN_LIVE_GROUP ? -1 : b === BUILTIN_LIVE_GROUP ? 1 : 0));
    return order;
  }, [allChannels]);

  useEffect(() => {
    if (group !== LIVE_GROUP_ALL && !groups.includes(group)) setGroup(LIVE_GROUP_ALL);
  }, [groups, group]);

  const visibleChannels = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return allChannels.filter((channel) => {
      if (group !== LIVE_GROUP_ALL && channel.group !== group) return false;
      if (!kw) return true;
      return channel.name.toLowerCase().includes(kw) || channel.group.toLowerCase().includes(kw);
    });
  }, [allChannels, group, keyword]);

  const anySubLoading = subscriptions.some((sub) => subState[sub.id]?.loading);
  const fourKCount = allChannels.filter((channel) => channel.quality === '4K').length;

  const handleRefresh = () => {
    for (const sub of subscriptions) clearLiveSubscriptionCache(sub.url);
    setReloadTick((t) => t + 1);
    toast('已刷新直播频道', 'info');
  };

  const handleRemoveSubscription = (sub: LiveSubscription) => {
    clearLiveSubscriptionCache(sub.url);
    updateSettings({ liveSubscriptions: subscriptions.filter((item) => item.id !== sub.id) });
    toast(`已移除直播源「${sub.name}」`, 'info');
  };

  const handleAddSubscription = () => {
    const url = subUrl.trim();
    if (!/^https?:\/\//i.test(url)) {
      toast('直播源地址需以 http:// 或 https:// 开头', 'warning');
      return;
    }
    if (subscriptions.some((item) => item.url === url)) {
      toast('该直播源已经添加过了', 'info');
      return;
    }
    let name = subName.trim();
    if (!name) {
      try {
        name = new URL(url).hostname;
      } catch {
        name = '直播订阅';
      }
    }
    updateSettings({
      liveSubscriptions: [...subscriptions, { id: `sub-${Date.now()}`, name, url }],
    });
    setSubName('');
    setSubUrl('');
    toast(`已添加直播源「${name}」，正在加载频道…`, 'success');
  };

  return (
    <div className="view live-view">
      <div className="page-head live-head">
        <div>
          <span className="eyebrow">IPTV · LIVE NOW</span>
          <h1>电视直播</h1>
          <p>4K 超高清电视直播 · 本地代理加速与分片预取，换台秒开；支持添加自己的 M3U 直播源</p>
        </div>
        <div className="page-head-actions">
          <button type="button" className="btn btn-ghost" onClick={handleRefresh} disabled={anySubLoading}>
            {anySubLoading ? <Loader2 size={16} className="spin" /> : <RefreshCw size={16} />}
            刷新频道
          </button>
          <button type="button" className="btn btn-primary" onClick={() => setModalOpen(true)}>
            <Plus size={16} />
            添加直播源
          </button>
        </div>
      </div>

      <div className="live-stats">
        <div className="live-stat">
          <span className="live-stat-icon is-4k">
            <Tv2 size={18} />
          </span>
          <div>
            <strong>{fourKCount}</strong>
            <span>4K 超高清频道</span>
          </div>
        </div>
        <div className="live-stat">
          <span className="live-stat-icon is-live">
            <Play size={17} fill="currentColor" strokeWidth={0} />
          </span>
          <div>
            <strong>{allChannels.length}</strong>
            <span>当前可播频道</span>
          </div>
        </div>
        <div className="live-stat">
          <span className="live-stat-icon is-sub">
            <Link2 size={18} />
          </span>
          <div>
            <strong>{subscriptions.length}</strong>
            <span>自定义直播源</span>
          </div>
        </div>
        <div className="live-stat-note">
          <i className="live-pulse" />
          <span>
            {info.proxyBase && settings.proxyEnabled
              ? '直播流经本地代理转发，弱网更稳'
              : '点击任意频道即可全屏观看，支持频道切换、亮度和画面适配'}
          </span>
        </div>
      </div>

      <div className="live-toolbar">
        <div className="filter-chips">
          <button
            type="button"
            className={`filter-chip ${group === LIVE_GROUP_ALL ? 'is-active' : ''}`}
            onClick={() => setGroup(LIVE_GROUP_ALL)}
          >
            全部频道
          </button>
          {groups.map((name) => (
            <button
              key={name}
              type="button"
              className={`filter-chip ${group === name ? 'is-active' : ''}`}
              onClick={() => setGroup(name)}
            >
              {name}
            </button>
          ))}
        </div>
        <div className="live-search">
          <Search size={15} />
          <input
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder="搜索频道，如 湖南 / CCTV"
            aria-label="搜索直播频道"
          />
          {keyword ? (
            <button type="button" className="live-search-clear" onClick={() => setKeyword('')} title="清空搜索">
              <X size={13} />
            </button>
          ) : null}
        </div>
      </div>

      {subscriptions.some((sub) => subState[sub.id]?.error) ? (
        <div className="live-sub-errors">
          {subscriptions.map((sub) => {
            const status = subState[sub.id];
            if (!status?.error) return null;
            return (
              <div key={sub.id} className="live-sub-error">
                <AlertTriangle size={14} />
                <span>
                  直播源「{sub.name}」加载失败：{status.error}
                </span>
                <button type="button" className="btn btn-ghost btn-sm" onClick={handleRefresh}>
                  重试
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => handleRemoveSubscription(sub)}>
                  移除
                </button>
              </div>
            );
          })}
        </div>
      ) : null}

      {visibleChannels.length === 0 ? (
        <EmptyState
          icon={keyword ? Search : Tv2}
          title={keyword ? `没有找到与「${keyword}」匹配的频道` : '该分组暂无频道'}
          description={
            keyword
              ? '换个关键词试试，或清空搜索查看全部频道。'
              : '可以切换其他分组，或点击右上角「添加直播源」导入自己的 M3U 直播列表。'
          }
          action={
            <button type="button" className="btn btn-primary" onClick={() => { setKeyword(''); setGroup(LIVE_GROUP_ALL); }}>
              查看全部频道
            </button>
          }
        />
      ) : (
        <div className="live-grid">
          {visibleChannels.map((channel) => (
            <button
              key={channel.id}
              type="button"
              className={`live-card ${channel.quality === '4K' ? 'is-4k' : ''}`}
              onClick={() => onPlayLive(channel, allChannels)}
              title={`播放 ${channel.name}`}
            >
              <div className="live-card-visual" style={{ '--ch-hue': liveChannelHue(channel.id) } as CSSProperties}>
                <ChannelLogo channel={channel} imageUrl={imageUrl} />
                <span className="live-card-state">
                  <i />
                  LIVE
                </span>
                <span className={`live-card-quality ${channel.quality === '4K' ? 'is-4k' : ''}`}>
                  {channel.quality === '4K' ? '4K 超高清' : '高清'}
                </span>
                <span className="live-card-play">
                  <Play size={22} fill="currentColor" strokeWidth={0} />
                </span>
              </div>
              <div className="live-card-meta">
                <strong>{channel.name}</strong>
                <span>{channel.group}</span>
              </div>
            </button>
          ))}
        </div>
      )}

      {visibleChannels.length > 0 ? (
        <div className="live-foot">
          <span>
            共 <b>{visibleChannels.length}</b> 个频道
            {group !== LIVE_GROUP_ALL ? ` · 分组「${group}」` : ''}
          </span>
          <span>直播源来自公开网络，若个别频道失效可在播放器内切换频道或刷新重试</span>
        </div>
      ) : null}

      {modalOpen ? createPortal((
        <div className="live-modal-mask" onClick={() => setModalOpen(false)}>
          <div className="live-modal" onClick={(event) => event.stopPropagation()} role="dialog" aria-label="添加直播源">
            <div className="live-modal-head">
              <div>
                <h3>直播源管理</h3>
                <p>粘贴 M3U / M3U8 直播列表地址，频道会按分组自动解析</p>
              </div>
              <button type="button" className="drawer-close" onClick={() => setModalOpen(false)} title="关闭">
                <X size={18} />
              </button>
            </div>
            <div className="live-modal-body">
              <label className="live-field">
                <span>名称（可选）</span>
                <input
                  value={subName}
                  onChange={(event) => setSubName(event.target.value)}
                  placeholder="例如：我的 4K 直播源"
                  maxLength={24}
                />
              </label>
              <label className="live-field">
                <span>直播列表地址</span>
                <input
                  value={subUrl}
                  onChange={(event) => setSubUrl(event.target.value)}
                  placeholder="https://example.com/live.m3u"
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') handleAddSubscription();
                  }}
                />
              </label>
              <div className="live-modal-tip">
                支持标准 M3U（含 <code>#EXTINF</code> 与 <code>group-title</code>），列表内标有 4K / 超高清 的频道会自动归为 4K 频道。示例地址：
                <code>https://live.zbds.top/tv/iptv4.m3u</code>
              </div>
              <button type="button" className="btn btn-primary live-add-btn" onClick={handleAddSubscription}>
                <Plus size={16} />
                添加并加载频道
              </button>

              <div className="live-sub-list">
                <div className="drawer-section-label">
                  已添加的直播源 <span>{subscriptions.length} 个</span>
                </div>
                {subscriptions.length === 0 ? (
                  <div className="live-sub-empty">还没有添加自定义直播源，内置的 4K 超高清频道可以直接播放。</div>
                ) : (
                  subscriptions.map((sub) => {
                    const status = subState[sub.id];
                    return (
                      <div key={sub.id} className="live-sub-item">
                        <div className="live-sub-info">
                          <strong>{sub.name}</strong>
                          <span title={sub.url}>{sub.url}</span>
                        </div>
                        <div className="live-sub-side">
                          {status?.loading ? (
                            <em className="is-loading">
                              <Loader2 size={12} className="spin" />
                              加载中
                            </em>
                          ) : status?.error ? (
                            <em className="is-error">加载失败</em>
                          ) : (
                            <em>{status?.channels.length ?? 0} 个频道</em>
                          )}
                          <button
                            type="button"
                            className="pc-btn"
                            title="移除该直播源"
                            onClick={() => handleRemoveSubscription(sub)}
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </div>
      ), document.body) : null}
    </div>
  );
}
