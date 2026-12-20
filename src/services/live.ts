import { bridge } from '../bridge';
import type { LiveChannel, LiveSubscription } from '../types';

interface ExtInf {
  name: string;
  group?: string;
  logo?: string;
  referer?: string;
}

const SUB_CACHE_TTL = 5 * 60 * 1000;
const subCache = new Map<string, { at: number; channels: LiveChannel[] }>();

function parseExtinf(line: string, fallbackGroup: string): ExtInf {
  const attrs: Record<string, string> = {};
  const attrRe = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
  let match: RegExpExecArray | null;
  while ((match = attrRe.exec(line)) !== null) attrs[match[1].toLowerCase()] = match[2];
  let inQuote = false;
  let commaIdx = -1;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') inQuote = !inQuote;
    else if (ch === ',' && !inQuote) {
      commaIdx = i;
      break;
    }
  }
  let name = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : '';
  if (!name) name = attrs['tvg-name'] || '未命名频道';
  return {
    name,
    group: attrs['group-title'] || fallbackGroup,
    logo: attrs['tvg-logo'] || undefined,
    referer: attrs['http-referrer'] || attrs['referer'] || undefined,
  };
}

function is4kName(name: string): boolean {
  return /(^|[\s\-[\]【】])(4K|8K|UHD)(?=$|[\s\-[\]【】])|2160|超高清/i.test(name);
}

/** 解析 M3U / M3U8 直播列表为频道数组 */
export function parseM3uPlaylist(
  text: string,
  opts: { subscriptionId: string; fallbackGroup: string }
): LiveChannel[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const channels: LiveChannel[] = [];
  const seen = new Set<string>();
  let pending: ExtInf | null = null;
  let extraGroup = '';
  let extraReferer = '';

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#EXTINF')) {
      pending = parseExtinf(line, opts.fallbackGroup);
      extraGroup = '';
      extraReferer = '';
      continue;
    }
    if (line.startsWith('#EXTGRP:')) {
      extraGroup = line.slice('#EXTGRP:'.length).trim();
      continue;
    }
    if (line.startsWith('#EXTVLCOPT:')) {
      const opt = line.slice('#EXTVLCOPT:'.length);
      if (/^http-referrer=/i.test(opt)) extraReferer = opt.slice('http-referrer='.length).trim();
      continue;
    }
    if (line.startsWith('#')) continue;
    if (!/^https?:\/\//i.test(line)) {
      pending = null;
      continue;
    }
    if (!pending) continue;
    const url = line;
    const meta = pending;
    const key = `${meta.name}@@${url}`;
    pending = null;
    if (seen.has(key)) continue;
    seen.add(key);
    channels.push({
      id: `sub-${opts.subscriptionId}-${channels.length}`,
      name: meta.name,
      group: extraGroup || meta.group || opts.fallbackGroup,
      logo: meta.logo,
      urls: [url],
      referer: extraReferer || meta.referer,
      quality: is4kName(meta.name) ? '4K' : 'HD',
      origin: 'subscription',
      subscriptionId: opts.subscriptionId,
    });
    if (channels.length >= 1500) break;
  }
  return channels;
}

/** 拉取并解析用户添加的 M3U 订阅（5 分钟内存缓存，force 强制刷新） */
export async function fetchLiveSubscription(
  subscription: LiveSubscription,
  force = false
): Promise<LiveChannel[]> {
  const cached = subCache.get(subscription.url);
  if (!force && cached && Date.now() - cached.at < SUB_CACHE_TTL) return cached.channels;

  const resp = await bridge.apiRequest({ url: subscription.url, timeout: 15000 });
  if (!resp.ok || !resp.body) {
    throw new Error(resp.error || `HTTP ${resp.status}`);
  }
  const channels = parseM3uPlaylist(resp.body, {
    subscriptionId: subscription.id,
    fallbackGroup: subscription.name || '直播频道',
  });
  if (channels.length === 0) throw new Error('未解析到可用频道，请确认是 M3U / M3U8 直播列表');
  subCache.set(subscription.url, { at: Date.now(), channels });
  return channels;
}

export function clearLiveSubscriptionCache(url?: string): void {
  if (url) subCache.delete(url);
  else subCache.clear();
}
