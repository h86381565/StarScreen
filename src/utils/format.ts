export function pad2(n: number): string {
  const v = Math.max(0, Math.floor(Number.isFinite(n) ? n : 0));
  return v < 10 ? `0${v}` : String(v);
}

/** 秒 → mm:ss / hh:mm:ss */
export function formatTime(seconds: number): string {
  const total = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${pad2(m)}:${pad2(s)}` : `${pad2(m)}:${pad2(s)}`;
}

export function formatRuntime(seconds: number): string {
  const total = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  if (total <= 0) return '未知';
  if (total < 60) return `${total} 秒`;
  const m = Math.floor(total / 60);
  if (m < 60) return `${m} 分钟`;
  return `${Math.floor(m / 60)} 小时 ${m % 60} 分`;
}

export function formatCount(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '';
  if (value >= 100000000) return `${(value / 100000000).toFixed(1)} 亿`;
  if (value >= 10000) return `${(value / 10000).toFixed(1)} 万`;
  return String(Math.round(value));
}

export function formatDateLabel(timestamp: number): string {
  if (!timestamp) return '';
  const date = new Date(timestamp);
  const now = new Date();
  const diff = now.getTime() - timestamp;
  if (diff >= 0 && diff < 60 * 1000) return '刚刚';
  if (diff >= 0 && diff < 60 * 60 * 1000) return `${Math.floor(diff / 60000)} 分钟前`;
  if (diff >= 0 && diff < 24 * 60 * 60 * 1000) return `${Math.floor(diff / 3600000)} 小时前`;
  const sameYear = date.getFullYear() === now.getFullYear();
  const md = `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  return sameYear ? md : `${date.getFullYear()}-${md}`;
}

export function formatEpisodeProgress(progress: number, duration: number): string {
  if (!progress || progress < 5) return '';
  if (duration > 0 && progress / duration >= 0.985) return '已看完';
  return `看到 ${formatTime(progress)}`;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function truncate(text: string, max: number): string {
  const s = (text || '').trim();
  if (s.length <= max) return s;
  return `${s.slice(0, max)}…`;
}

export function cleanText(text: string | undefined | null): string {
  return (text || '').replace(/\s+/g, ' ').trim();
}
