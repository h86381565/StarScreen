// 采集接口探测：延迟、可用性、分类数、搜索支持
// 用法: node scripts/probe_sources.mjs
// 只做只读请求（ac=list / ac=detail&wd=），不修改任何远端数据
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/** 候选采集接口（来自公开网络整理列表 + 常见资源站，逐个实测） */
export const CANDIDATES = [
  // —— 当前已内置（作为基线对比）——
  { name: '非凡资源', api: 'https://api.ffzyapi.com/api.php/provide/vod/', builtin: true },
  { name: '无尽资源', api: 'https://api.wujinapi.com/api.php/provide/vod/', builtin: true },
  { name: '最大资源', api: 'https://api.zuidapi.com/api.php/provide/vod/', builtin: true },
  // —— 公开列表 2026-07 ——
  { name: '360资源', api: 'https://360zy.com/api.php/provide/vod/' },
  { name: '非凡影视(ffzy5)', api: 'https://ffzy5.tv/api.php/provide/vod' },
  { name: '极速资源', api: 'https://jszyapi.com/api.php/provide/vod/' },
  { name: '极速资源(api)', api: 'https://api.jszyapi.com/api.php/provide/vod/' },
  { name: '魔都资源', api: 'https://www.mdzyapi.com/api.php/provide/vod/' },
  { name: '暴风资源', api: 'https://bfzyapi.com/api.php/provide/vod/' },
  { name: '暴风资源(apibfzy)', api: 'https://apibfzy.com/api.php/provide/vod/' },
  { name: '豆瓣资源', api: 'https://dbzy.tv/api.php/provide/vod/' },
  { name: '魔爪资源', api: 'https://mozhuazy.com/api.php/provide/vod/' },
  { name: '天涯资源', api: 'https://tyyszy.com/api.php/provide/vod/' },
  { name: '电影天堂', api: 'http://caiji.dyttzyapi.com/api.php/provide/vod/' },
  { name: '如意资源', api: 'http://cj.rycjapi.com/api.php/provide/vod/' },
  { name: '量子资源', api: 'https://cj.lziapi.com/api.php/provide/vod/' },
  { name: '量子资源(lzcaiji)', api: 'https://cj.lzcaiji.com/api.php/provide/vod/' },
  { name: '光速影视', api: 'https://api.guangsuapi.com/api.php/provide/vod/' },
  { name: '火狐资源', api: 'https://hhzyapi.com/api.php/provide/vod/' },
  { name: '红牛影视', api: 'https://www.hongniuzy2.com/api.php/provide/vod/' },
  { name: '红牛影视(api)', api: 'https://api.hongniuzy2.com/api.php/provide/vod/' },
  { name: '樱花资源', api: 'https://m3u8.apiyhzy.com/api.php/provide/vod/' },
  { name: '黑木耳', api: 'https://json.heimuer.xyz/api.php/provide/vod/' },
  { name: '无尽资源(.me)', api: 'https://api.wujinapi.me/api.php/provide/vod/' },
  { name: '茅台资源', api: 'https://caiji.maotaizy.cc/api.php/provide/vod/' },
  { name: '卧龙资源', api: 'https://wolongzyw.com/api.php/provide/vod/' },
  { name: '索尼资源', api: 'https://suoniapi.com/api.php/provide/vod/' },
  { name: '爱坤资源', api: 'https://ikunzyapi.com/api.php/provide/vod/' },
  { name: '八戒影视', api: 'http://cj.bajiecaiji.com/inc/apijson_vod.php' },
  { name: '八戒官采', api: 'https://www.bajiezy.xyz/provide/vod/' },
  { name: '忆梦资源', api: 'http://anltv.cn/provide/vod/' },
  { name: 'fox资源', api: 'https://api.foxzyapi.com/provide/vod/' },
  { name: '想看资源', api: 'https://m3u8.xiangkanapi.com/provide/vod/' },
  { name: '易看资源', api: 'https://api.yikanapi.com/provide/vod/' },
  { name: '快车资源', api: 'https://caiji.kczyapi.com/api.php/provide/vod/' },
  { name: '虎牙资源', api: 'https://www.huyaapi.com/api.php/provide/vod/' },
  { name: '新浪资源', api: 'https://api.xinlangapi.com/xinlangapi.php/provide/vod/' },
  { name: '旺旺短剧', api: 'https://wwzy.tv/api.php/provide/vod/' },
  // —— 其他常见资源站补充 ——
  { name: '天空资源', api: 'https://api.tiankongapi.com/api.php/provide/vod/' },
  { name: '闪电资源', api: 'https://sdzyapi.com/api.php/provide/vod/' },
  { name: '闪电资源(api)', api: 'https://api.sdzyapi.com/api.php/provide/vod/' },
  { name: '快看资源', api: 'https://api.kuaikan-api.com/api.php/provide/vod/' },
  { name: '金鹰资源', api: 'https://api.jinyingzy.com/api.php/provide/vod/' },
  // —— 2026-11-27 整理的线路清单（TVBox / MoonTV 默认源）——
  { name: '电影天堂(dyttcj)', api: 'https://api.dyttcj.com/api.php/provide/vod/' },
  { name: '电影天堂(caiji)', api: 'https://caiji.dyttzyapi.com/api.php/provide/vod/' },
  { name: '天涯资源(备用)', api: 'https://tyyszyapi.com/api.php/provide/vod/' },
  { name: '360资源(zz)', api: 'https://360zyzz.com/api.php/provide/vod/' },
  { name: '百度资源', api: 'https://api.apibdzy.com/api.php/provide/vod/' },
  { name: '红牛资源(www)', api: 'https://www.hongniuzy2.com/api.php/provide/vod/' },
  { name: '新浪资源(.me)', api: 'https://api.xinlangapi.me/xinlangapi.php/provide/vod/' },
  { name: 'CK资源', api: 'https://ckzy.me/api.php/provide/vod/' },
  { name: '豪华资源', api: 'https://hhzyapi.com/api.php/provide/vod/' },
  { name: '速博资源', api: 'https://subocj.com/api.php/provide/vod/' },
  { name: '爱奇艺资源', api: 'https://iqiyizyapi.com/api.php/provide/vod/' },
  { name: '猫眼资源', api: 'https://api.maoyanapi.top/api.php/provide/vod/' },
  { name: '金鹰点播', api: 'https://jinyingzy.com/api.php/provide/vod/' },
  { name: '金鹰资源(jyzyapi)', api: 'https://jyzyapi.com/provide/vod/' },
  { name: '优酷资源', api: 'https://api.ukuapi88.com/api.php/provide/vod/' },
  { name: '优酷资源(u)', api: 'https://api.ukuapi.com/api.php/provide/vod/' },
  { name: '艾旦影视', api: 'https://lovedan.net/api.php/provide/vod/' },
  { name: '魔都(caiji)', api: 'https://caiji.moduapi.cc/api.php/provide/vod/' },
  { name: '量子资源(lzzyapi)', api: 'https://lzzyapi.com/api.php/provide/vod/' },
  { name: '最大资源(zuidazy)', api: 'https://zuidazy.me/api.php/provide/vod/' },
  { name: '非凡资源(cj)', api: 'https://cj.ffzyapi.com/api.php/provide/vod/' },
  { name: '1080资源', api: 'https://api.1080zyku.com/inc/apijson.php' },
  { name: '优质资源', api: 'https://api.yzzy-api.com/inc/apijson.php' },
  { name: '飘零资源', api: 'https://p2100.net/api.php/provide/vod/' },
];

function withQuery(api, params) {
  const u = new URL(api);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return u.toString();
}

async function timedFetch(url, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const t0 = performance.now();
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': UA, Accept: 'application/json,text/plain,*/*' },
      redirect: 'follow',
    });
    const buf = Buffer.from(await res.arrayBuffer());
    const ms = Math.round(performance.now() - t0);
    return { ok: res.ok, status: res.status, ms, bytes: buf.length, text: buf.toString('utf8') };
  } catch (err) {
    const ms = Math.round(performance.now() - t0);
    const cause = err?.cause?.code || err?.name || 'ERR';
    return { ok: false, status: 0, ms, bytes: 0, error: `${cause}${err?.message ? ': ' + String(err.message).slice(0, 80) : ''}` };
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

async function probeOne(src, timeoutMs) {
  const listUrl = withQuery(src.api, { ac: 'list' });
  const runs = [];
  for (let i = 0; i < 2; i += 1) {
    const r = await timedFetch(listUrl, timeoutMs);
    runs.push(r);
    if (!r.ok || r.bytes === 0) break;
    await new Promise((res) => setTimeout(res, 200));
  }
  const best = runs.filter((r) => r.ok && r.bytes > 0).sort((a, b) => a.ms - b.ms)[0];
  const out = {
    name: src.name,
    api: src.api,
    builtin: Boolean(src.builtin),
    latencyMs: best ? best.ms : Math.min(...runs.map((r) => r.ms)),
    samples: runs.map((r) => (r.ok ? r.ms : r.error)),
    ok: false,
    classes: 0,
    listCount: 0,
    total: 0,
    sizeKB: 0,
    sampleTitle: '',
    playFrom: '',
    searchSupport: 'n/a', // yes / no / partial / n/a
    searchMatched: 0,
    searchReturned: 0,
    note: '',
  };

  if (!best) {
    out.note = runs[0]?.error || 'unreachable';
    return out;
  }

  let env;
  try {
    env = parseJsonLoose(best.text);
  } catch {
    out.note = `non-json (${best.text.slice(0, 60).replace(/\s+/g, ' ')}…)`;
    return out;
  }

  const list = Array.isArray(env.list) ? env.list : [];
  const classes = Array.isArray(env.class) ? env.class : [];
  out.ok = true;
  out.classes = classes.length;
  out.listCount = list.length;
  out.total = Number(env.total) || 0;
  out.sizeKB = Math.round(best.bytes / 1024);
  out.sampleTitle = String(list[0]?.vod_name ?? '').slice(0, 20);
  out.playFrom = String(list[0]?.vod_play_from ?? '').split('$$$').slice(0, 3).join('|').slice(0, 40);

  // 搜索支持检测：ac=detail&wd=庆余年
  const searchUrl = withQuery(src.api, { ac: 'detail', wd: '庆余年', pg: '1' });
  const sr = await timedFetch(searchUrl, timeoutMs);
  if (sr.ok && sr.bytes > 0) {
    try {
      const sEnv = parseJsonLoose(sr.text);
      const sList = Array.isArray(sEnv.list) ? sEnv.list : [];
      const matched = sList.filter((it) => String(it?.vod_name ?? '').includes('庆余年')).length;
      out.searchReturned = sList.length;
      out.searchMatched = matched;
      if (sList.length === 0) out.searchSupport = 'no';
      else if (matched === 0) out.searchSupport = 'no';
      else if (matched === sList.length) out.searchSupport = 'yes';
      else out.searchSupport = `partial ${matched}/${sList.length}`;
    } catch {
      out.searchSupport = 'parse-err';
    }
  } else {
    out.searchSupport = 'req-fail';
  }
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

const TIMEOUT = Number(process.env.PROBE_TIMEOUT || 9000);
const CONCURRENCY = Number(process.env.PROBE_CONCURRENCY || 10);

// 按 API 地址去重（保留首个出现的名称）
const TARGETS = [...new Map(CANDIDATES.map((c) => [c.api.replace(/\/+$/, ''), c])).values()];

const outFile = process.env.PROBE_OUT || path.join(ROOT, '.e2e', 'api_probe.json');
let runTargets = TARGETS;
let retryMode = false;
if (process.env.PROBE_RETRY === '1' && fs.existsSync(outFile)) {
  const prev = JSON.parse(fs.readFileSync(outFile, 'utf8'));
  const retryApis = new Set([
    ...(prev.unavailable || []).map((x) => x.api),
    ...(prev.available || [])
      .filter((x) => ['parse-err', 'req-fail'].includes(x.searchSupport))
      .map((x) => x.api),
  ]);
  runTargets = TARGETS.filter((t) => retryApis.has(t.api));
  retryMode = true;
  console.log(`[retry] 复测 ${runTargets.length} 个上一轮失败/异常的接口`);
}

const t0 = Date.now();
const results = await runPool(runTargets, CONCURRENCY, async (src, idx) => {
  const r = await probeOne(src, TIMEOUT);
  const flag = r.ok ? `OK  ${String(r.latencyMs).padStart(5)}ms  cls=${String(r.classes).padStart(2)}  total=${String(r.total).padStart(6)}  search=${r.searchSupport}` : `FAIL ${String(r.latencyMs).padStart(5)}ms  ${r.note}`;
  console.log(`[${String(idx + 1).padStart(2)}/${runTargets.length}] ${src.name.padEnd(16, ' ')} ${flag}`);
  return r;
});

if (retryMode) {
  const prev = JSON.parse(fs.readFileSync(outFile, 'utf8'));
  const merged = new Map();
  for (const r of [...(prev.available || []), ...(prev.unavailable || [])]) merged.set(r.api, r);
  for (const r of results) merged.set(r.api, r);
  const all = [...merged.values()];
  results.length = 0;
  results.push(...all);
}

const okResults = results.filter((r) => r.ok).sort((a, b) => a.latencyMs - b.latencyMs);

console.log('\n================= 可用接口（按延迟升序）=================');
console.log('延迟(ms)  分类  搜索       名称              大小KB  播放组                       接口');
for (const r of okResults) {
  console.log(
    `${String(r.latencyMs).padStart(6)}  ${String(r.classes).padStart(4)}  ${String(r.searchSupport).padEnd(10, ' ')} ${r.name.padEnd(16, ' ')} ${String(r.sizeKB).padStart(6)}  ${String(r.playFrom || '-').padEnd(26, ' ')} ${r.api}`
  );
}

console.log('\n================= 不可用接口 =================');
for (const r of results.filter((x) => !x.ok)) {
  console.log(`${r.name.padEnd(16, ' ')} ${String(r.latencyMs).padStart(5)}ms  ${r.note}  ${r.api}`);
}

// outFile 已在前面定义
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(
  outFile,
  JSON.stringify({ probeAt: new Date().toISOString(), timeoutMs: TIMEOUT, available: okResults, unavailable: results.filter((x) => !x.ok) }, null, 2)
);
console.log(`\n耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s，结果已写入 ${outFile}`);
