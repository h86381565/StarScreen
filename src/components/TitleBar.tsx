import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowLeft, ArrowRight, Copy, Search, Square, X, Minus } from 'lucide-react';
import { bridge } from '../bridge';
import { useApp } from '../context/AppContext';
import { LogoMark } from './Logo';

interface TitleBarProps {
  query: string;
  canBack: boolean;
  canForward: boolean;
  onBack: () => void;
  onForward: () => void;
  onHome: () => void;
  onSearch: (keyword: string) => void;
}

export function TitleBar({ query, canBack, canForward, onBack, onForward, onHome, onSearch }: TitleBarProps) {
  const { info } = useApp();
  const [value, setValue] = useState(query);
  const [maximized, setMaximized] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setValue(query);
  }, [query]);

  useEffect(() => {
    let alive = true;
    bridge.window
      .isMaximized()
      .then((v) => {
        if (alive) setMaximized(Boolean(v));
      })
      .catch(() => undefined);
    const off = bridge.window.onMaximizeChange((v) => setMaximized(v));
    return () => {
      alive = false;
      off();
    };
  }, []);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && ['k', 'f'].includes(event.key.toLowerCase())) {
        event.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const keyword = value.trim();
    if (!keyword) {
      inputRef.current?.focus();
      return;
    }
    onSearch(keyword);
    inputRef.current?.blur();
  };

  return (
    <header className="titlebar">
      <button type="button" className="tb-brand" onClick={onHome} title="返回首页">
        <LogoMark size={27} />
        <span className="tb-brand-name">星幕</span>
        <span className="tb-brand-sub">StarScreen</span>
      </button>

      <div className="tb-nav">
        <button type="button" className="tb-icon-btn" disabled={!canBack} onClick={onBack} title="后退 (Alt + ←)">
          <ArrowLeft size={17} />
        </button>
        <button type="button" className="tb-icon-btn" disabled={!canForward} onClick={onForward} title="前进 (Alt + →)">
          <ArrowRight size={17} />
        </button>
      </div>

      <form className="tb-search" onSubmit={submit}>
        <Search size={16} className="tb-search-icon" />
        <input
          ref={inputRef}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder="搜索电影、剧集、综艺、动漫…"
          spellCheck={false}
          autoComplete="off"
          aria-label="全局搜索"
        />
        {value ? (
          <button
            type="button"
            className="tb-search-clear"
            title="清空"
            onClick={() => {
              setValue('');
              inputRef.current?.focus();
            }}
          >
            <X size={14} />
          </button>
        ) : (
          <kbd className="tb-search-kbd">Ctrl K</kbd>
        )}
      </form>

      <div className="tb-spacer" />

      <span className="tb-version" title={`Electron ${info.electron}`}>
        v{info.version}
      </span>

      <div className="tb-wincontrols">
        <button type="button" className="tb-winbtn" title="最小化" onClick={() => void bridge.window.minimize()}>
          <Minus size={16} />
        </button>
        <button
          type="button"
          className="tb-winbtn"
          title={maximized ? '还原' : '最大化'}
          onClick={() => {
            void Promise.resolve(bridge.window.toggleMaximize()).then((v) => {
              if (typeof v === 'boolean') setMaximized(v);
            });
          }}
        >
          {maximized ? <Copy size={13} /> : <Square size={13} />}
        </button>
        <button type="button" className="tb-winbtn tb-winclose" title="关闭" onClick={() => void bridge.window.close()}>
          <X size={17} />
        </button>
      </div>
    </header>
  );
}
