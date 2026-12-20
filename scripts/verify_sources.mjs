// 深度验证：对上一轮探活通过的接口复测延迟，并验证 搜索 → 详情 → m3u8 播放地址
// 用法: node scripts/verify_sources.mjs [api_probe.json 路径]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const TIMEOUT = Number(process.env.VERIFY_TIMEOUT || 12000);
const CONCURRENCY = Number(process.env.VERIFY_CONCURRENCY || 3);
const KEYWORD = process.env.VERIFY_KEYWORD || '庆余年';

const probeFile = process.argv[2] || path.join(ROOT, '.e2e', 'api_probe.json');
const probe = JSON.parse(fs.readFileSync(probeFile, 'utf8'));
const SOURCES = probe.available.map((x) => ({ name: x.name, api: x.api }));

function withQuery(api, params) {
  const u = new URL(api);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return u.toString();
}

async function timedFetch(url, { timeout = TIMEOUT, headers = {}, method = 'GET' } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  const t0 = performance.now();
  try {
    const res = await fetch(url, {
      method,
      signal: ctrl.signal,
      redirect: 'follow',
      headers: { 'User-Agent': UA, Accept: '*/*', ...headers },
    });
    const buf = Buffer.from(await res.arrayBuffer());
    return { ok: res.ok, status: res.status, ms: Math.round(performance.now() - t0), bytes: buf.length, text: buf.toString('utf8'), headers: res.headers };
  } catch (err) {
    return { ok: false, status: 0, ms: Math.round(performance.now() - t0), error: err?.cause?.code || err?.name || 'ERR', text: '' };
  } finally {
    clearTimeout(timer);
  }
}

function parseJsonLoose(text) {
  let s = text.replace(/^\uFEFF/, '').trim();
  if (!s.startsWith('{') && !s.startsWith('[')) {
    const i = s.indexOf('{');
    const j = s.lastIndexOf('}');
    if (i >= 0 && j > i) s = s.slice(i, j + 1);
  }
  return JSON.parse(s);
}

const median = (arr) => {
  const a = [...arr].sort((x, y) => x - y);
  if (!a.length) return 0;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : Math.round((a[m - 1] + a[m]) / 2);
};

function pickPlayUrl(item) {
  const froms = String(item?.vod_play_from ?? '').split('$$$');
  const groups = String(item?.vod_play_url ?? '').split('$$$');
  const lines = [];
  groups.forEach((group, gi) => {
    const eps = group
      .split('#')
      .map((seg) => {
        const idx = seg.indexOf('$');
        return idx >= 0 ? { name: seg.slice(0, idx), url: seg.slice(idx + 1) } : { name: '', url: seg };
      })
      .filter((e) => e.url);
    const media = eps.find((e) => /\.(m3u8|mp4|flv)(\?|$)/i.test(e.url));
    if (media) lines.push({ from: froms[gi] || `line${gi}`, url: media.url, ep: media.name, total: eps.length });
  });
  return lines;
}

async function verifyOne(src) {
  const out = {
    name: src.name,
    api: src.api,
    listMs: [],
    listMedian: 0,
    classes: 0,
    total: 0,
    search: { status: 'n/a', ms: 0, matched: 0, returned: 0 },
    detailMs: 0,
    detailPlayable: false,
    line: '',
    playUrl: '',
    playHost: '',
    playMs: 0,
    playStatus: 0,
    playOk: false,
    playError: '',
  };

  // 1) 列表延迟 3 次
  const listUrl = withQuery(src.api, { ac: 'list' });
  for (let i = 0; i < 3; i += 1) {
    const r = await timedFetch(listUrl);
    if (r.ok && r.bytes > 0) {
      out.listMs.push(r.ms);
      if (!out.classes) {
        try {
          const env = parseJsonLoose(r.text);
          out.classes = Array.isArray(env.class) ? env.class.length : 0;
          out.total = Number(env.total) || 0;
        } catch {
          /* ignore */
        }
      }
    }
    await new Promise((res) => setTimeout(res, 150));
  }
  out.listMedian = median(out.listMs);
  if (!out.listMs.length) {
    out.search.status = 'list-fail';
    return out;
  }

  // 2) 搜索
  const searchUrl = withQuery(src.api, { ac: 'detail', wd: KEYWORD, pg: '1' });
  const sr = await timedFetch(searchUrl);
  let targetId = 0;
  if (sr.ok && sr.bytes > 0) {
    out.search.ms = sr.ms;
    try {
      const env = parseJsonLoose(sr.text);
      const list = Array.isArray(env.list) ? env.list : [];
      const matched = list.filter((it) => String(it?.vod_name ?? '').includes(KEYWORD));
      out.search.returned = list.length;
      out.search.matched = matched.length;
      out.search.status = !list.length ? 'no' : !matched.length ? 'no' : matched.length === list.length ? 'yes' : `partial ${matched.length}/${list.length}`;
      if (matched.length) targetId = Number(matched[0].vod_id ?? matched[0].id) || 0;
    } catch {
      out.search.status = 'parse-err';
    }
  } else {
    out.search.status = 'req-fail';
  }

  // 3) 详情（获取播放地址）
  let item = null;
  if (targetId) {
    const dr = await timedFetch(withQuery(src.api, { ac: 'detail', ids: String(targetId) }));
    out.detailMs = dr.ms;
    if (dr.ok && dr.bytes > 0) {
      try {
        const env = parseJsonLoose(dr.text);
        item = (env.list || [])[0] || null;
      } catch {
        /* ignore */
      }
    }
  }
  if (!item) return out;

  const lines = pickPlayUrl(item);
  out.detailPlayable = lines.length > 0;
  if (!lines.length) return out;
  const first = lines[0];
  out.line = first.from;
  out.playUrl = first.url;

  // 4) m3u8 播放地址探测（只取前 2KB）
  try {
    const pu = new URL(first.url);
    out.playHost = pu.host;
  } catch {
    /* ignore */
  }
  const pr = await timedFetch(first.url, { timeout: 15000, headers: { Range: 'bytes=0-2047', Referer: new URL(src.api).origin + '/' } });
  out.playMs = pr.ms;
  out.playStatus = pr.status;
  out.playOk = pr.ok && pr.text.includes('#EXTM3U');
  if (!out.playOk) out.playError = pr.error || `status=${pr.status} ct=${pr.headers?.get('content-type') || '-'}`;
  return out;
}

async function runPool(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  async function loop() {
    while (next < items.length) {
      const idx = next;
      next += 1;
      results[idx] = await worker(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, loop));
  return results;
}

const t0 = Date.now();
const results = await runPool(SOURCES, CONCURRENCY, async (src, idx) => {
  const r = await verifyOne(src);
  console.log(
    `[${String(idx + 1).padStart(2)}/${SOURCES.length}] ${src.name.padEnd(16, ' ')} list=${String(r.listMedian).padStart(5)}ms(${r.listMs.join('/') || '-'})  cls=${String(r.classes).padStart(2)}  search=${r.search.status.padEnd(11, ' ')}(${r.search.ms}ms)  detail=${r.detailMs}ms  线路=${r.line || '-'}  play=${r.playOk ? 'OK ' + r.playMs + 'ms' : 'FAIL ' + (r.playError || 'no-line')}`
  );
  return r;
});

const sorted = [...results].sort((a, b) => a.listMedian - b.listMedian);
console.log('\n================= 深度验证结果（按列表延迟中位数升序）=================');
console.log('列表中位  分类   搜索          详情ms  线路          播放m3u8(状态/耗时)   名称              播放域名');
for (const r of sorted) {
  console.log(
    `${String(r.listMedian).padStart(6)}ms  ${String(r.classes).padStart(4)}  ${String(r.search.status).padEnd(11, ' ')}  ${String(r.detailMs).padStart(5)}  ${String(r.line || '-').padEnd(11, ' ')}  ${(r.playOk ? 'OK' : 'FAIL') + ' ' + (r.playMs ? r.playMs + 'ms' : '-')} (${r.playStatus || '-'})`.padEnd(22, ' ') +
      `  ${r.name.padEnd(16, ' ')} ${r.playHost || '-'}`
  );
}

const outFile = process.env.VERIFY_OUT || path.join(ROOT, '.e2e', 'api_verified.json');
fs.writeFileSync(outFile, JSON.stringify({ verifiedAt: new Date().toISOString(), keyword: KEYWORD, results: sorted }, null, 2));
console.log(`\n耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s，结果已写入 ${outFile}`);
