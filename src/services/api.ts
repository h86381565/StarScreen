import { bridge } from '../bridge';
import type { ClassItem, Episode, PlayLine, PlaybackSession, SourceConfig, VideoItem } from '../types';

type RawRecord = Record<string, any>;

export interface ApiEnvelope {
  code?: number | string;
  msg?: string;
  page?: number | string;
  pagecount?: number | string;
  total?: number | string;
  list?: RawRecord[];
  class?: RawRecord[];
}

const CLASS_CACHE_TTL = 10 * 60 * 1000;
const classCache = new Map<string, { at: number; classes: ClassItem[] }>();

function apiUrl(api: string, params: Record<string, string | number>): string {
  const base = api.trim();
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') query.set(key, String(value));
  }
  const qs = query.toString();
  if (!qs) return base;
  if (base.endsWith('?') || base.endsWith('&')) return `${base}${qs}`;
  return `${base}${base.includes('?') ? '&' : '?'}${qs}`;
}

function extractJson(text: string): string {
  let body = text.replace(/^\uFEFF/, '').trim();
  if (!body) return body;
  // 兼容 JSONP: callback({...})
  const jsonp = /^[\w$.]+\s*\(([\s\S]*)\)\s*;?$/.exec(body);
  if (jsonp) body = jsonp[1].trim();
  if (!body.startsWith('{') && !body.startsWith('[')) {
    const start = body.indexOf('{');
    const end = body.lastIndexOf('}');
    if (start >= 0 && end > start) body = body.slice(start, end + 1);
  }
  return body;
}

async function requestEnvelope(url: string, label: string): Promise<ApiEnvelope> {
  const res = await bridge.apiRequest({ url, timeout: 15000 });
  if (!res.ok) {
    if (res.error) {
      if (/超时|timeout/i.test(res.error)) throw new Error(`${label}请求超时，请稍后重试或切换数据源`);
      throw new Error(res.error);
    }
    throw new Error(`${label}响应异常（HTTP ${res.status}）`);
  }
  const body = extractJson(res.body || '');
  if (!body) throw new Error(`${label}返回内容为空`);
  let data: ApiEnvelope;
  try {
    data = JSON.parse(body) as ApiEnvelope;
  } catch {
    throw new Error(`${label}返回的不是有效的 JSON 数据`);
  }
  if (data && data.code !== undefined && String(data.code) !== '1') {
    throw new Error(data.msg ? `${label}：${data.msg}` : `${label}返回错误（code=${data.code}）`);
  }
  return data;
}

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, code) => {
      const n = Number(code);
      return Number.isFinite(n) && n > 0 && n < 0x10ffff ? String.fromCodePoint(n) : '';
    })
    .replace(/&amp;/gi, '&');
}

export function stripHtml(html: string | undefined | null): string {
  const text = String(html || '')
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  return decodeEntities(text)
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function pickScore(...values: unknown[]): string {
  for (const value of values) {
    const n = Number.parseFloat(String(value ?? ''));
    if (Number.isFinite(n) && n > 0) return n.toFixed(1);
  }
  return '';
}

function pickPic(raw: RawRecord): string {
  const candidates = [raw.vod_pic, raw.vod_pic_thumb, raw.vod_pic_slide];
  for (const c of candidates) {
    const url = String(c || '').trim();
    if (/^https?:\/\//i.test(url)) return url;
    if (url.startsWith('//')) return `https:${url}`;
  }
  return '';
}

export function isLikelyMediaUrl(url: string): boolean {
  if (!/^https?:\/\//i.test(url)) return false;
  if (/\.(m3u8|mp4|flv|mkv|webm|mov)(\?|#|$)/i.test(url)) return true;
  if (/\/(hls|m3u8)\//i.test(url) || /m3u8/i.test(url)) return true;
  return false;
}

const LINE_LABELS: Array<[RegExp, string]> = [
  [/ffm3u8/i, '非凡直连'],
  [/^feifan/i, '非凡云播'],
  [/wjm3u8/i, '无尽直连'],
  [/zuidam3u8/i, '最大直连'],
  [/lzm3u8|lziapi|liangzi/i, '量子直连'],
  [/kuaikan/i, '快看直连'],
  [/heimuer/i, '黑木耳直连'],
  [/m3u8/i, '极速直连'],
  [/mp4/i, 'MP4 线路'],
];

export function lineLabel(rawName: string, index: number): string {
  const name = (rawName || '').trim();
  if (!name) return `线路 ${index + 1}`;
  for (const [pattern, label] of LINE_LABELS) {
    if (pattern.test(name)) return label;
  }
  return name;
}

export function parsePlayLines(playFrom: string, playUrl: string): PlayLine[] {
  if (!playUrl) return [];
  const froms = String(playFrom || '').split('$$$');
  const blocks = String(playUrl || '').split('$$$');
  const lines: PlayLine[] = [];

  blocks.forEach((block, index) => {
    if (!block || !block.trim()) return;
    const episodes: Episode[] = [];
    block.split('#').forEach((segment, epIndex) => {
      const seg = segment.trim();
      if (!seg) return;
      const dollar = seg.indexOf('$');
      let name = '';
      let url = '';
      if (dollar === -1) {
        url = seg;
      } else {
        name = seg.slice(0, dollar).trim();
        url = seg.slice(dollar + 1).trim();
      }
      if (!/^https?:\/\//i.test(url)) return;
      if (!name) name = block.split('#').length > 1 ? `第${epIndex + 1}集` : '正片';
      episodes.push({ name, url });
    });
    if (episodes.length === 0) return;
    const rawName = (froms[index] || '').trim();
    const playableCount = episodes.filter((ep) => isLikelyMediaUrl(ep.url)).length;
    lines.push({
      name: lineLabel(rawName, index),
      rawName,
      episodes,
      playable: playableCount > 0,
    });
  });

  return lines;
}

export function normalizeItem(raw: RawRecord, sourceId: string): VideoItem {
  const playFrom = String(raw.vod_play_from || '');
  const playUrl = String(raw.vod_play_url || '');
  return {
    id: String(raw.vod_id ?? raw.id ?? ''),
    sourceId,
    name: String(raw.vod_name ?? raw.name ?? '未知影片').trim(),
    pic: pickPic(raw),
    remarks: String(raw.vod_remarks ?? raw.remarks ?? '').trim(),
    typeName: String(raw.type_name ?? '').trim(),
    typeId: String(raw.type_id ?? ''),
    typeId1: String(raw.type_id_1 ?? ''),
    year: String(raw.vod_year ?? '').trim(),
    area: String(raw.vod_area ?? '').trim(),
    lang: String(raw.vod_lang ?? '').trim(),
    score: pickScore(raw.vod_score, raw.vod_douban_score),
    time: String(raw.vod_time ?? '').trim(),
    hits: Number(raw.vod_hits) || 0,
    actor: String(raw.vod_actor ?? '').trim(),
    director: String(raw.vod_director ?? '').trim(),
    content: stripHtml(raw.vod_content || raw.vod_blurb || ''),
    blurb: stripHtml(raw.vod_blurb || '').slice(0, 160),
    classText: String(raw.vod_class ?? '').trim(),
    playFrom,
    playUrl,
    lines: parsePlayLines(playFrom, playUrl),
  };
}

export async function fetchClasses(source: SourceConfig, force = false): Promise<ClassItem[]> {
  const key = source.api;
  const cached = classCache.get(key);
  if (!force && cached && Date.now() - cached.at < CLASS_CACHE_TTL) return cached.classes;
  const url = apiUrl(source.api, { ac: 'list', pg: 1 });
  const data = await requestEnvelope(url, source.name);
  const classes: ClassItem[] = [];
  const seen = new Set<string>();
  for (const raw of data.class || []) {
    const id = String(raw.type_id ?? '');
    const name = String(raw.type_name ?? '').trim();
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);
    classes.push({ id, name });
  }
  if (classes.length > 0) classCache.set(key, { at: Date.now(), classes });
  return classes;
}

export interface PageResult {
  items: VideoItem[];
  total: number;
  page: number;
  pagecount: number;
}

/**
 * 电影解说 / 速看 / 影评等二次剪辑内容的识别规则：
 * 采集站通常把这些内容单独放进「电影解说 / 影视解说」分类，或在片名后加「[电影解说]」「解说版」等后缀。
 */
const EXPLAINER_PATTERN = /解说|速看|影评|拉片|讲电影|说电影|影视剪辑|电影剪辑/;

export function isExplainerItem(
  item: Pick<VideoItem, 'name' | 'typeName' | 'classText' | 'remarks'>
): boolean {
  return (
    EXPLAINER_PATTERN.test(item.name || '') ||
    EXPLAINER_PATTERN.test(item.typeName || '') ||
    EXPLAINER_PATTERN.test(item.classText || '') ||
    EXPLAINER_PATTERN.test(item.remarks || '')
  );
}

let explainerFilterEnabled = true;

/** 由设置同步：是否过滤解说 / 速看等非原片内容（默认开启） */
export function setExplainerFilter(enabled: boolean): void {
  explainerFilterEnabled = enabled;
}

export async function fetchPage(
  source: SourceConfig,
  options: { page?: number; typeId?: string; keyword?: string } = {}
): Promise<PageResult> {
  const page = Math.max(1, options.page || 1);
  const params: Record<string, string | number> = { ac: 'detail', pg: page };
  if (options.typeId) params.t = options.typeId;
  if (options.keyword) params.wd = options.keyword;
  const url = apiUrl(source.api, params);
  const data = await requestEnvelope(url, source.name);
  const list = Array.isArray(data.list) ? data.list : [];
  const normalized = list.map((raw) => normalizeItem(raw, source.id));
  const items = explainerFilterEnabled ? normalized.filter((item) => !isExplainerItem(item)) : normalized;
  const total = Number(data.total) || list.length;
  return {
    items,
    total: Math.max(0, total - (normalized.length - items.length)),
    page: Number(data.page) || page,
    pagecount: Number(data.pagecount) || 1,
  };
}

export async function fetchDetail(source: SourceConfig, vodId: string): Promise<VideoItem> {
  const url = apiUrl(source.api, { ac: 'detail', ids: vodId });
  const data = await requestEnvelope(url, source.name);
  const list = Array.isArray(data.list) ? data.list : [];
  if (list.length === 0) throw new Error('未找到该影片的详情数据');
  return normalizeItem(list[0], source.id);
}

export type MatchKind = 'name' | 'actor' | 'director';

/** 搜索关键词归一化：去首尾空白、忽略大小写与空白字符，便于匹配「张若昀 / 白客」这类写法 */
export function normalizeKeyword(value: string): string {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '');
}

/**
 * 判断影片与关键词的匹配方式：片名 > 演员 > 导演。
 * 采集接口的 wd 参数在部分资源站只检索片名，支持演员 / 导演检索的站点
 * （如量子资源、暴风资源）会直接在服务端返回演员命中项，这里统一做识别。
 */
export function matchKind(item: Pick<VideoItem, 'name' | 'actor' | 'director'>, keyword: string): MatchKind | null {
  const kw = normalizeKeyword(keyword);
  if (!kw) return null;
  if (normalizeKeyword(item.name).includes(kw)) return 'name';
  if (normalizeKeyword(item.actor).includes(kw)) return 'actor';
  if (normalizeKeyword(item.director).includes(kw)) return 'director';
  return null;
}

/** 从演员 / 导演字段中取出与关键词命中的那个名字，用于结果卡片展示 */
export function matchedPerson(field: string, keyword: string): string {
  const kw = normalizeKeyword(keyword);
  if (!kw) return '';
  const names = String(field || '')
    .split(/[,，、/|]+/)
    .map((n) => n.trim())
    .filter(Boolean);
  return names.find((n) => normalizeKeyword(n).includes(kw)) || '';
}

/**
 * 聚合搜索单个数据源：服务端 wd 检索 + 客户端二次过滤。
 * 过滤条件为 片名 / 演员 / 导演 任一包含关键词，避免把服务端返回的演员命中项误删。
 */
export async function searchSource(source: SourceConfig, keyword: string): Promise<VideoItem[]> {
  const kw = keyword.trim();
  if (!normalizeKeyword(kw)) return [];
  const result = await fetchPage(source, { keyword: kw, page: 1 });
  return result.items.filter((item) => matchKind(item, kw) !== null);
}

export interface CategoryResult {
  items: VideoItem[];
  failed: number;
  totalFailed: boolean;
}

export async function fetchCategory(
  source: SourceConfig,
  typeIds: string[],
  page = 1
): Promise<CategoryResult> {
  if (typeIds.length === 0) return { items: [], failed: 0, totalFailed: false };
  if (typeIds.length === 1) {
    const res = await fetchPage(source, { typeId: typeIds[0], page });
    return { items: res.items, failed: 0, totalFailed: false };
  }
  const settled = await Promise.allSettled(typeIds.map((id) => fetchPage(source, { typeId: id, page })));
  const seen = new Set<string>();
  const items: VideoItem[] = [];
  let failed = 0;
  let firstError = '';
  for (const result of settled) {
    if (result.status === 'rejected') {
      failed += 1;
      if (!firstError) {
        firstError = result.reason instanceof Error ? result.reason.message : String(result.reason);
      }
      continue;
    }
    for (const item of result.value.items) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      items.push(item);
    }
  }
  if (failed === settled.length) {
    throw new Error(firstError || '分类数据加载失败');
  }
  items.sort((a, b) => (b.time || '').localeCompare(a.time || ''));
  return { items, failed, totalFailed: false };
}

export async function fetchRelated(source: SourceConfig, typeId: string, excludeId: string): Promise<VideoItem[]> {
  if (!typeId) return [];
  try {
    const res = await fetchPage(source, { typeId, page: 1 });
    return res.items.filter((item) => item.id !== excludeId).slice(0, 12);
  } catch {
    return [];
  }
}

export function getDefaultLineIndex(lines: PlayLine[], preferredRawName?: string): number {
  if (lines.length === 0) return 0;
  if (preferredRawName) {
    const byName = lines.findIndex((line) => line.rawName === preferredRawName);
    if (byName >= 0) return byName;
  }
  const playable = lines.findIndex((line) => line.playable);
  return playable >= 0 ? playable : 0;
}

/**
 * 当前片源失效（m3u8 404 等）时，在其他已启用数据源中查找同名且存在可播线路的影片。
 * 仅接受归一化片名完全一致的条目（避免播到不相干的片段）；各数据源并行检索，
 * 任意一个源先验证到可播版本即刻返回，避免被慢源拖住。
 */
export async function findFallbackPlayback(
  sources: SourceConfig[],
  item: VideoItem,
  episodeIndex: number,
  triedSources: string[] = []
): Promise<PlaybackSession | null> {
  const exclude = new Set([item.sourceId, ...triedSources]);
  const candidates = sources.filter((s) => s.enabled && !exclude.has(s.id));
  const target = normalizeKeyword(item.name);
  if (candidates.length === 0 || !target) return null;
  return new Promise((resolve) => {
    let pending = candidates.length;
    let settled = false;
    const finish = (value: PlaybackSession | null) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    for (const source of candidates) {
      void (async () => {
        try {
          const list = await searchSource(source, item.name);
          const hit = list.find((x) => normalizeKeyword(x.name) === target);
          if (hit) {
            const detail = await fetchDetail(source, hit.id);
            const lineIndex = getDefaultLineIndex(detail.lines);
            const line = detail.lines[lineIndex];
            if (line && line.playable && line.episodes.length > 0) {
              finish({
                item: detail,
                lineIndex,
                episodeIndex: Math.min(Math.max(0, episodeIndex), line.episodes.length - 1),
                triedSources: [...triedSources, item.sourceId],
              });
            }
          }
        } catch {
          // 该源不可用 / 无匹配，继续等其他源
        } finally {
          pending -= 1;
          if (pending === 0) finish(null);
        }
      })();
    }
  });
}
