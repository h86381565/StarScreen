import { useEffect, useMemo, useRef, useState } from 'react';
import { Film } from 'lucide-react';
import { useApp } from '../context/AppContext';

interface PosterImageProps {
  src: string;
  alt: string;
  className?: string;
}

/** 1x1 透明占位图：未进入视口附近前不发起任何网络请求 */
const PLACEHOLDER = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

/**
 * 封面图：
 * 1) 仅在接近视口（含横向滚动行）时才挂真实地址，首屏只请求真正可见的封面；
 * 2) 优先走本地图片代理（主进程多路并发 + 磁盘缓存），代理失败回退直连原站，再失败显示占位图。
 */
export function PosterImage({ src, alt, className }: PosterImageProps) {
  const { imageUrl } = useApp();
  const imgRef = useRef<HTMLImageElement>(null);
  const candidates = useMemo(() => {
    const list: string[] = [];
    if (src) {
      const proxied = imageUrl(src);
      if (proxied && proxied !== src) list.push(proxied);
      list.push(src);
    }
    return list;
  }, [src, imageUrl]);
  const [attempt, setAttempt] = useState(0);
  const [nearView, setNearView] = useState(false);

  useEffect(() => {
    setAttempt(0);
    setNearView(false);
  }, [src, imageUrl]);

  useEffect(() => {
    if (nearView) return;
    const el = imgRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setNearView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setNearView(true);
          observer.disconnect();
        }
      },
      { rootMargin: '260px 260px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [nearView, src, imageUrl]);

  if (!src || attempt >= candidates.length) {
    return (
      <div className={`poster-fallback ${className || ''}`} aria-label={alt}>
        <Film size={30} strokeWidth={1.4} />
        <span>{(alt || '影').slice(0, 1)}</span>
      </div>
    );
  }

  return (
    <img
      ref={imgRef}
      className={`poster-img ${className || ''}`}
      src={nearView ? candidates[attempt] : PLACEHOLDER}
      alt={alt}
      loading="lazy"
      decoding="async"
      draggable={false}
      onError={() => {
        if (nearView) setAttempt((n) => n + 1);
      }}
    />
  );
}
