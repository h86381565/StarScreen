import {
  Clapperboard,
  Compass,
  Film,
  Flame,
  Heart,
  History,
  Mic,
  Settings,
  Sparkles,
  Tv,
  Tv2,
  Zap,
  RefreshCw,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useApp } from '../context/AppContext';
import type { Route, SectionKey } from '../types';

interface SidebarProps {
  route: Route;
  onNavigate: (route: Route) => void;
}

interface NavItem {
  key: string;
  label: string;
  icon: LucideIcon;
  route: Route;
}

const CATEGORY_ITEMS: Array<{ section: SectionKey; label: string; icon: LucideIcon }> = [
  { section: 'movie', label: '电影', icon: Film },
  { section: 'series', label: '剧集', icon: Tv },
  { section: 'variety', label: '综艺', icon: Mic },
  { section: 'anime', label: '动漫', icon: Sparkles },
  { section: 'ethics', label: '伦理片', icon: Flame },
  { section: 'short', label: '短剧', icon: Zap },
];

const MINE_ITEMS: NavItem[] = [
  { key: 'favorites', label: '我的收藏', icon: Heart, route: { name: 'favorites' } },
  { key: 'history', label: '播放记录', icon: History, route: { name: 'history' } },
  { key: 'settings', label: '设置', icon: Settings, route: { name: 'settings' } },
];

export function Sidebar({ route, onNavigate }: SidebarProps) {
  const { activeSource, sources } = useApp();
  const enabledCount = sources.filter((s) => s.enabled).length;

  const isActive = (key: string): boolean => {
    if (route.name === key) return true;
    if (route.name === 'category' && route.section === key) return true;
    return false;
  };

  return (
    <aside className="sidebar">
      <nav className="sidebar-nav" aria-label="主导航">
        <div className="nav-group">
          <button
            type="button"
            className={`nav-item ${isActive('home') ? 'is-active' : ''}`}
            onClick={() => onNavigate({ name: 'home' })}
          >
            <Compass size={18} />
            <span>首页</span>
          </button>
          {CATEGORY_ITEMS.map(({ section, label, icon: Icon }) => (
            <button
              key={section}
              type="button"
              className={`nav-item ${isActive(section) ? 'is-active' : ''}`}
              onClick={() => onNavigate({ name: 'category', section })}
            >
              <Icon size={18} />
              <span>{label}</span>
            </button>
          ))}
          <button
            type="button"
            className={`nav-item nav-live-item ${isActive('live') ? 'is-active' : ''}`}
            onClick={() => onNavigate({ name: 'live' })}
          >
            <Tv2 size={18} />
            <span>电视直播</span>
            <em className="nav-live-badge">
              <i />
              LIVE
            </em>
          </button>
        </div>

        <div className="nav-divider" />

        <div className="nav-group">
          <div className="nav-caption">我的片库</div>
          {MINE_ITEMS.map(({ key, label, icon: Icon, route: itemRoute }) => (
            <button
              key={key}
              type="button"
              className={`nav-item ${isActive(key) ? 'is-active' : ''}`}
              onClick={() => onNavigate(itemRoute)}
            >
              <Icon size={18} />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </nav>

      <div className="sidebar-footer">
        <button type="button" className="source-card" onClick={() => onNavigate({ name: 'settings' })} title="管理数据源">
          <div className="source-card-top">
            <span className="source-card-label">
              <Clapperboard size={13} />
              当前数据源
            </span>
            <span className="source-card-switch">
              <RefreshCw size={12} />
              切换
            </span>
          </div>
          <div className="source-card-name">
            <i className="source-dot" style={{ background: activeSource.color, boxShadow: `0 0 10px ${activeSource.color}` }} />
            <span>{activeSource.name}</span>
            {activeSource.tag ? <em>{activeSource.tag}</em> : null}
          </div>
          <div className="source-card-meta">已启用 {enabledCount} 个数据源 · 本地代理加速</div>
        </button>
        <p className="sidebar-tip">本应用仅聚合展示第三方接口数据</p>
      </div>
    </aside>
  );
}
