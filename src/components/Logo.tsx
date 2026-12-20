import { useId } from 'react';

export function LogoMark({ size = 28 }: { size?: number }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id={`ss-logo-${id}`} x1="4" y1="2" x2="44" y2="46" gradientUnits="userSpaceOnUse">
          <stop stopColor="#ff8f52" />
          <stop offset="0.55" stopColor="#ff6a3d" />
          <stop offset="1" stopColor="#ffb347" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="44" height="44" rx="14" fill={`url(#ss-logo-${id})`} />
      <rect x="2" y="2" width="44" height="44" rx="14" stroke="rgba(255,255,255,0.22)" strokeWidth="1" />
      <path d="M19.2 14.8c0-1.1 1.2-1.8 2.2-1.2l13.4 8.2c.9.6.9 1.9 0 2.4l-13.4 8.2c-1 .6-2.2-.1-2.2-1.2V14.8Z" fill="#140b07" />
      <path d="M14 17.5l.9 2.4 2.4.9-2.4.9-.9 2.4-.9-2.4-2.4-.9 2.4-.9.9-2.4Z" fill="#fff7e8" opacity="0.92" />
    </svg>
  );
}
