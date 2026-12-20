import { useEffect, useRef, useState } from 'react';
import { Film } from 'lucide-react';
import { useApp } from '../context/AppContext';

interface PosterImageProps {
  src: string;
  alt: string;
  className?: string;
}

export function PosterImage({ src, alt, className }: PosterImageProps) {
  const { proxyUrl, info } = useApp();
  const [current, setCurrent] = useState(src);
  const [failed, setFailed] = useState(false);
  const triedProxy = useRef(false);

  useEffect(() => {
    setCurrent(src);
    setFailed(false);
    triedProxy.current = false;
  }, [src]);

  if (!src || failed) {
    return (
      <div className={`poster-fallback ${className || ''}`} aria-label={alt}>
        <Film size={30} strokeWidth={1.4} />
        <span>{(alt || '影').slice(0, 1)}</span>
      </div>
    );
  }

  return (
    <img
      className={`poster-img ${className || ''}`}
      src={current}
      alt={alt}
      loading="lazy"
      draggable={false}
      onError={() => {
        if (!triedProxy.current && info.proxyBase) {
          triedProxy.current = true;
          const proxied = proxyUrl(src, '');
          if (proxied && proxied !== src) {
            setCurrent(proxied);
            return;
          }
        }
        setFailed(true);
      }}
    />
  );
}
