import { useState } from 'react';
import type { CSSProperties, FormEvent } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Code2,
  Database,
  ExternalLink,
  FolderOpen,
  Heart,
  History,
  Info,
  Keyboard,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Trash2,
  Volume2,
  XCircle,
} from 'lucide-react';
import { bridge, isElectron } from '../bridge';
import { DEFAULT_SETTINGS, useApp } from '../context/AppContext';
import { fetchClasses } from '../services/api';
import type { SourceConfig, VideoFit } from '../types';
import { LogoMark } from '../components/Logo';

const SHORTCUTS: Array<[string, string]> = [
  ['空格 / K', '播放 / 暂停'],
  ['← / →', '快退 / 快进 10 秒'],
  ['↑ / ↓', '音量加 / 减'],
  ['[ / ]', '画面亮度减 / 加'],
  ['\\', '画面亮度恢复 100%'],
  ['F', '全屏切换'],
  ['M', '静音切换'],
  ['N', '下一集'],
  ['P', '画中画'],
  ['Esc', '退出全屏 / 收起选集 / 退出播放'],
  ['Ctrl K', '聚焦全局搜索'],
  ['Alt ← / →', '后退 / 前进'],
];

const REPO_URL = 'https://github.com/h86381565/StarScreen';

function Toggle({
  checked,
  onChange,
  disabled = false,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={checked ? '已开启' : '已关闭'}
      className={`toggle ${checked ? 'is-on' : ''}`}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span />
    </button>
  );
}

interface TestResult {
  ok: boolean;
  text: string;
}

export function SettingsView() {
  const {
    settings,
    updateSettings,
    sources,
    activeSource,
    setActiveSource,
    toggleSource,
    addCustomSource,
    removeCustomSource,
    favorites,
    history,
    clearHistory,
    clearSearchHistory,
    toast,
    info,
  } = useApp();

  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, TestResult>>({});
  const [formName, setFormName] = useState('');
  const [formApi, setFormApi] = useState('');
  const [formError, setFormError] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);

  const testSource = async (source: SourceConfig) => {
    if (testingId) return;
    setTestingId(source.id);
    setTestResults((prev) => {
      const next = { ...prev };
      delete next[source.id];
      return next;
    });
    const started = performance.now();
    try {
      const classes = await fetchClasses(source, true);
      if (classes.length === 0) {
        throw new Error('未返回任何分类，这不是有效的 MacCMS 采集接口（TVBox 配置地址 / XML 接口 / 爬虫脚本均无法直连），或该接口已失效');
      }
      const ms = Math.round(performance.now() - started);
      setTestResults((prev) => ({
        ...prev,
        [source.id]: { ok: true, text: `连接正常 · ${ms}ms · ${classes.length} 个分类` },
      }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [source.id]: { ok: false, text: err instanceof Error ? err.message : '连接失败' },
      }));
    } finally {
      setTestingId(null);
    }
  };

  const handleAddSource = (event: FormEvent) => {
    event.preventDefault();
    setFormError('');
    const result = addCustomSource(formName, formApi);
    if (!result.ok) {
      setFormError(result.error || '添加失败，请检查输入内容');
      return;
    }
    setFormName('');
    setFormApi('');
  };

  const handleReset = () => {
    updateSettings({ ...DEFAULT_SETTINGS, searchHistory: settings.searchHistory });
    setConfirmReset(false);
    setTestResults({});
    toast('已恢复默认设置', 'success');
  };

  const openLink = (url: string) => {
    void bridge.openExternal(url);
  };

  return (
    <div className="view settings-view">
      <div className="page-head">
        <div>
          <span className="eyebrow">PREFERENCES</span>
          <h1>设置</h1>
          <p>管理数据源、播放偏好与本地数据</p>
        </div>
      </div>

      <div className="settings-stack">
        {/* 数据源管理 */}
        <section className="settings-card">
          <div className="settings-card-head">
            <div className="settings-card-icon">
              <Server size={19} />
            </div>
            <div>
              <h2>数据源管理</h2>
              <p>内置多个 MacCMS 采集接口，支持测速、启停与添加自定义接口</p>
            </div>
          </div>
          <div className="settings-card-body">
            <div className="source-list">
              {sources.map((source) => {
                const isActive = source.id === activeSource.id;
                const test = testResults[source.id];
                return (
                  <div key={source.id} className={`source-row ${isActive ? 'is-active' : ''} ${!source.enabled ? 'is-off' : ''}`}>
                    <div className="source-row-main">
                      <span
                        className="source-logo"
                        style={{
                          background: `${source.color}1c`,
                          color: source.color,
                          borderColor: `${source.color}44`,
                        }}
                      >
                        <Database size={18} />
                      </span>
                      <div className="source-row-info">
                        <div className="source-row-title">
                          <strong>{source.name}</strong>
                          {source.tag ? (
                            <span className="mini-tag" style={{ color: source.color, borderColor: `${source.color}55`, background: `${source.color}14` }}>
                              {source.tag}
                            </span>
                          ) : null}
                          {isActive ? <span className="mini-tag mini-tag-active">当前使用</span> : null}
                          {!source.enabled ? <span className="mini-tag mini-tag-off">已停用</span> : null}
                        </div>
                        <code className="source-row-url" title={source.api}>
                          {source.api}
                        </code>
                        {test ? (
                          <span className={`source-test-result ${test.ok ? 'is-ok' : 'is-fail'}`}>
                            {test.ok ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
                            {test.text}
                          </span>
                        ) : null}
                      </div>
                    </div>
                    <div className="source-row-actions">
                      <button
                        type="button"
                        className="btn btn-ghost btn-xs"
                        disabled={testingId !== null}
                        onClick={() => void testSource(source)}
                      >
                        {testingId === source.id ? <Loader2 size={13} className="spin" /> : <Activity size={13} />}
                        测速
                      </button>
                      {!isActive && source.enabled ? (
                        <button type="button" className="btn btn-ghost btn-xs" onClick={() => setActiveSource(source.id)}>
                          设为当前
                        </button>
                      ) : null}
                      {!source.builtin ? (
                        confirmDeleteId === source.id ? (
                          <>
                            <button
                              type="button"
                              className="btn btn-danger btn-xs"
                              onClick={() => {
                                removeCustomSource(source.id);
                                setConfirmDeleteId(null);
                              }}
                            >
                              确认删除
                            </button>
                            <button type="button" className="btn btn-ghost btn-xs" onClick={() => setConfirmDeleteId(null)}>
                              取消
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-ghost btn-xs btn-icon-danger"
                            title="删除自定义数据源"
                            onClick={() => setConfirmDeleteId(source.id)}
                          >
                            <Trash2 size={13} />
                          </button>
                        )
                      ) : null}
                      <Toggle checked={source.enabled} onChange={() => toggleSource(source.id)} />
                    </div>
                  </div>
                );
              })}
            </div>

            <form className="source-add-form" onSubmit={handleAddSource}>
              <div className="source-add-title">
                <span>
                  <Plus size={15} />
                  添加自定义采集接口
                </span>
                <em>兼容 MacCMS V10 JSON 接口（ac=list / ac=detail / wd 搜索）</em>
              </div>
              <div className="source-add-fields">
                <input
                  value={formName}
                  onChange={(event) => {
                    setFormName(event.target.value);
                    setFormError('');
                  }}
                  placeholder="数据源名称，如：我的资源站"
                  maxLength={20}
                  aria-label="数据源名称"
                />
                <input
                  value={formApi}
                  onChange={(event) => {
                    setFormApi(event.target.value);
                    setFormError('');
                  }}
                  placeholder="接口地址，如：https://example.com/api.php/provide/vod/"
                  aria-label="接口地址"
                  spellCheck={false}
                />
                <button type="submit" className="btn btn-primary">
                  <Plus size={16} />
                  添加并启用
                </button>
              </div>
              {formError ? (
                <div className="form-error">
                  <AlertTriangle size={14} />
                  {formError}
                </div>
              ) : null}
            </form>
          </div>
        </section>

        {/* 播放设置 */}
        <section className="settings-card">
          <div className="settings-card-head">
            <div className="settings-card-icon">
              <SlidersHorizontal size={19} />
            </div>
            <div>
              <h2>播放设置</h2>
              <p>调整播放器行为，获得更顺手的观影体验</p>
            </div>
          </div>
          <div className="settings-card-body">
            <div className="setting-row">
              <div>
                <strong>过滤解说 / 速看版本</strong>
                <p>自动隐藏「电影解说」「影视解说」「速看」等二次剪辑内容，只保留原片</p>
              </div>
              <Toggle
                checked={settings.filterExplainers}
                onChange={(next) => updateSettings({ filterExplainers: next })}
              />
            </div>

            <div className="setting-row">
              <div>
                <strong>自动连播下一集</strong>
                <p>当前剧集播放结束后，自动切换到下一集</p>
              </div>
              <Toggle checked={settings.autoNext} onChange={(next) => updateSettings({ autoNext: next })} />
            </div>

            <div className="setting-row">
              <div>
                <strong>记忆播放进度</strong>
                <p>自动记录每部影片看到的时间点，下次打开时继续播放</p>
              </div>
              <Toggle
                checked={settings.rememberProgress}
                onChange={(next) => updateSettings({ rememberProgress: next })}
              />
            </div>

            <div className="setting-row">
              <div>
                <strong>
                  本地媒体代理
                  <span className="setting-status">
                    <ShieldCheck size={13} />
                    {info.proxyBase ? '已就绪' : '不可用'}
                  </span>
                </strong>
                <p>通过本机代理转发 m3u8 与视频分片（并行预取加速），并为封面图提供多路并发预取与磁盘缓存，绕过跨域、防盗链限制，建议保持开启</p>
              </div>
              <Toggle
                checked={settings.proxyEnabled && Boolean(info.proxyBase)}
                disabled={!info.proxyBase}
                onChange={(next) => updateSettings({ proxyEnabled: next })}
              />
            </div>

            <div className="setting-row">
              <div>
                <strong>默认音量</strong>
                <p>每次进入播放器时的初始音量</p>
              </div>
              <div className="setting-inline">
                <Volume2 size={17} />
                <input
                  className="settings-range"
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={Math.round(settings.defaultVolume * 100)}
                  style={{ '--fill': `${settings.defaultVolume * 100}%` } as CSSProperties}
                  onChange={(event) => updateSettings({ defaultVolume: Number(event.target.value) / 100 })}
                  aria-label="默认音量"
                />
                <span className="setting-inline-val">{Math.round(settings.defaultVolume * 100)}%</span>
              </div>
            </div>

            <div className="setting-row">
              <div>
                <strong>画面亮度</strong>
                <p>播放器中可随时用太阳按钮或 [ / ] 快捷键调节，恢复默认按 \ 或点「恢复默认」</p>
              </div>
              <div className="setting-inline">
                <Sun size={17} />
                <input
                  className="settings-range"
                  type="range"
                  min={50}
                  max={200}
                  step={5}
                  value={Math.round((settings.playerBrightness ?? 1) * 100)}
                  style={
                    {
                      '--fill': `${(((settings.playerBrightness ?? 1) * 100 - 50) / 150) * 100}%`,
                    } as CSSProperties
                  }
                  onChange={(event) =>
                    updateSettings({ playerBrightness: Number(event.target.value) / 100 })
                  }
                  aria-label="画面亮度"
                />
                <span className="setting-inline-val">{Math.round((settings.playerBrightness ?? 1) * 100)}%</span>
              </div>
            </div>

            <div className="setting-row">
              <div>
                <strong>画面适配</strong>
                <p>默认铺满窗口、不留黑边；「完整显示」保留全部画面，窗口比例不符时上下 / 左右会出现黑边</p>
              </div>
              <div className="setting-inline-buttons">
                {(
                  [
                    ['cover', '铺满窗口'],
                    ['contain', '完整显示'],
                  ] as Array<[VideoFit, string]>
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    className={`btn btn-sm ${settings.playerFit === value ? 'btn-primary' : 'btn-ghost'}`}
                    onClick={() => updateSettings({ playerFit: value })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="setting-row">
              <div>
                <strong>自动裁剪片源黑边</strong>
                <p>起播后自动识别并裁掉片源自带的上下 / 左右黑边，宽银幕电影也能铺满画面</p>
              </div>
              <Toggle
                checked={settings.playerAutoCrop}
                onChange={(next) => updateSettings({ playerAutoCrop: next })}
              />
            </div>

            <div className="setting-row">
              <div>
                <strong>
                  画面修复（画质增强）
                  <span className="setting-status">{settings.pictureRepair?.enabled ? '已开启' : '已关闭'}</span>
                </strong>
                <p>锐化细节、提升对比度与色彩并轻度降噪，缓解低码率片源发糊、发灰；播放器「修复」面板可切换标准 / 超清 / 柔和或微调各项强度</p>
              </div>
              <Toggle
                checked={Boolean(settings.pictureRepair?.enabled)}
                onChange={(next) =>
                  updateSettings({
                    pictureRepair: { ...settings.pictureRepair, enabled: next },
                  })
                }
              />
            </div>

            <div className="shortcut-block">
              <div className="shortcut-title">
                <Keyboard size={16} />
                播放器快捷键
              </div>
              <div className="shortcut-grid">
                {SHORTCUTS.map(([keys, desc]) => (
                  <div className="shortcut-item" key={keys}>
                    <kbd>{keys}</kbd>
                    <span>{desc}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* 本地数据 */}
        <section className="settings-card">
          <div className="settings-card-head">
            <div className="settings-card-icon">
              <Database size={19} />
            </div>
            <div>
              <h2>本地数据</h2>
              <p>所有收藏、播放记录与设置均保存在本机，不会上传到云端</p>
            </div>
          </div>
          <div className="settings-card-body">
            <div className="data-stats">
              <div className="data-stat">
                <Heart size={17} />
                <strong>{favorites.length}</strong>
                <span>收藏影片</span>
              </div>
              <div className="data-stat">
                <History size={17} />
                <strong>{history.length}</strong>
                <span>播放记录</span>
              </div>
              <div className="data-stat">
                <Search size={17} />
                <strong>{settings.searchHistory.length}</strong>
                <span>搜索记录</span>
              </div>
            </div>

            <div className="setting-row">
              <div>
                <strong>播放记录</strong>
                <p>清除所有影片的观看进度与历史记录</p>
              </div>
              <div className="setting-inline-buttons">
                {confirmClearHistory ? (
                  <>
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={() => {
                        clearHistory();
                        toast('播放记录已清空', 'info');
                        setConfirmClearHistory(false);
                      }}
                    >
                      确认清空
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirmClearHistory(false)}>
                      取消
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={history.length === 0}
                    onClick={() => setConfirmClearHistory(true)}
                  >
                    <Trash2 size={15} />
                    清空播放记录
                  </button>
                )}
              </div>
            </div>

            <div className="setting-row">
              <div>
                <strong>搜索记录</strong>
                <p>清除搜索框中保存的最近搜索关键词</p>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={settings.searchHistory.length === 0}
                onClick={() => {
                  clearSearchHistory();
                  toast('搜索记录已清空', 'info');
                }}
              >
                <Trash2 size={15} />
                清空搜索记录
              </button>
            </div>

            <div className="setting-row">
              <div>
                <strong>数据存储目录</strong>
                <p>收藏、历史与设置保存为本地 JSON 文件，可随时备份</p>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={!isElectron}
                onClick={() => void bridge.openDataFolder()}
              >
                <FolderOpen size={15} />
                打开数据目录
              </button>
            </div>

            <div className="setting-row">
              <div>
                <strong>恢复默认设置</strong>
                <p>重置播放偏好与数据源配置（将清除自定义数据源），收藏和播放记录会保留</p>
              </div>
              {confirmReset ? (
                <div className="setting-inline-buttons">
                  <button type="button" className="btn btn-danger btn-sm" onClick={handleReset}>
                    确认恢复
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirmReset(false)}>
                    取消
                  </button>
                </div>
              ) : (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirmReset(true)}>
                  <RotateCcw size={15} />
                  恢复默认
                </button>
              )}
            </div>
          </div>
        </section>

        {/* 关于 */}
        <section className="settings-card about-card">
          <div className="about-head">
            <LogoMark size={52} />
            <div className="about-title">
              <h2>
                星幕 <span>StarScreen</span>
                <em>v{info.version}</em>
              </h2>
              <p>面向桌面端的沉浸式影视聚合播放器 · 内置多个影视采集接口，开箱即用</p>
            </div>
            <div className="about-actions">
              <button type="button" className="btn btn-glass btn-sm" onClick={() => openLink(REPO_URL)}>
                <Code2 size={15} />
                GitHub 仓库
                <ExternalLink size={13} />
              </button>
              <button type="button" className="btn btn-glass btn-sm" onClick={() => openLink(`${REPO_URL}/issues`)}>
                <Info size={15} />
                问题反馈
              </button>
            </div>
          </div>
          <div className="about-body">
            <div className="tech-chips">
              <span>Electron {info.electron}</span>
              <span>React 19</span>
              <span>TypeScript</span>
              <span>Vite</span>
              <span>Hls.js</span>
              <span>MacCMS V10 API</span>
              <span>Chromium {info.chrome}</span>
            </div>
            <p className="about-note">
              星幕本身不存储任何影视资源，影片元数据与视频流均来自第三方采集接口，播放链路通过本机代理转发。
              本软件仅供学习与技术交流使用，请遵守所在地相关法律法规，支持正版影视内容。
            </p>
            <div className="about-meta">
              <span>
                <RefreshCw size={13} /> 版本 v{info.version}
              </span>
              <span>
                <Server size={13} /> 数据源 {sources.filter((s) => s.enabled).length} / {sources.length} 个已启用
              </span>
              <span>
                <FolderOpen size={13} /> 数据仅保存在本机
              </span>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
