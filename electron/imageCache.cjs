'use strict';

const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { URL } = require('node:url');

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_REDIRECTS = 4;
const FETCH_TIMEOUT = 20000;
/** 并发上限：浏览器对单域名只开 6 个连接，代理侧并发可把图片服务器的长首字节等待重叠起来 */
const MAX_FETCHES = 10;
const MEM_CACHE_MAX_BYTES = 32 * 1024 * 1024;
const MEM_CACHE_MAX_ENTRIES = 400;
const DISK_CACHE_MAX_BYTES = 320 * 1024 * 1024;
const DISK_CACHE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const PRUNE_EVERY_WRITES = 60;

const httpAgent = new http.Agent({
  keepAlive: true,
  keepAliveMsecs: 60000,
  maxSockets: 12,
  maxFreeSockets: 12,
  scheduling: 'lifo',
  timeout: 60000,
});
const httpsAgent = new https.Agent({
  keepAlive: true,
  keepAliveMsecs: 60000,
  maxSockets: 12,
  maxFreeSockets: 12,
  scheduling: 'lifo',
  maxCachedSessions: 128,
  timeout: 60000,
});

function sniffImageType(buf) {
  if (!buf || buf.length < 12) return '';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return 'image/gif';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (buf[0] === 0x42 && buf[1] === 0x4d) return 'image/bmp';
  if (buf.toString('ascii', 4, 8) === 'ftyp') {
    const brand = buf.toString('ascii', 8, 12);
    if (brand.startsWith('avif') || brand.startsWith('avis')) return 'image/avif';
    if (brand.startsWith('heic') || brand.startsWith('heix') || brand.startsWith('mif1')) return 'image/heic';
  }
  const head = buf.toString('utf8', 0, Math.min(buf.length, 512)).trimStart();
  if (/^(<\?xml|<svg)/i.test(head) && /<svg[\s>]/i.test(head)) return 'image/svg+xml';
  return '';
}

function decodeBody(buf, encoding) {
  const enc = String(encoding || '').toLowerCase();
  try {
    if (enc === 'gzip' || enc === 'x-gzip') return zlib.gunzipSync(buf);
    if (enc === 'br') return zlib.brotliDecompressSync(buf);
    if (enc === 'deflate') {
      try {
        return zlib.inflateSync(buf);
      } catch {
        return zlib.inflateRawSync(buf);
      }
    }
  } catch {
    // 解码失败时退回原始字节
  }
  return buf;
}

function requestOnce(urlStr, headers, redirects = 0) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(urlStr);
    } catch {
      reject(new Error('invalid image url'));
      return;
    }
    const isHttps = parsed.protocol === 'https:';
    const mod = isHttps ? https : parsed.protocol === 'http:' ? http : null;
    if (!mod) {
      reject(new Error('unsupported image protocol'));
      return;
    }
    const req = mod.request(
      parsed,
      {
        method: 'GET',
        headers,
        agent: isHttps ? httpsAgent : httpAgent,
        timeout: FETCH_TIMEOUT,
      },
      (upstream) => {
        const status = upstream.statusCode || 502;
        if ([301, 302, 303, 307, 308].includes(status) && upstream.headers.location && redirects < MAX_REDIRECTS) {
          upstream.resume();
          let next;
          try {
            next = new URL(upstream.headers.location, parsed).toString();
          } catch {
            reject(new Error('invalid image redirect'));
            return;
          }
          requestOnce(next, headers, redirects + 1).then(resolve, reject);
          return;
        }
        const chunks = [];
        let size = 0;
        upstream.on('data', (chunk) => {
          size += chunk.length;
          if (size > MAX_IMAGE_BYTES) {
            upstream.destroy(new Error('image too large'));
            return;
          }
          chunks.push(chunk);
        });
        upstream.on('error', reject);
        upstream.on('end', () => resolve({ status, headers: upstream.headers, raw: Buffer.concat(chunks) }));
      }
    );
    req.on('timeout', () => req.destroy(new Error('image request timeout')));
    req.on('error', reject);
    req.end();
  });
}

function fetchRemote(url, referer) {
  return requestOnce(url, {
    'User-Agent': UA,
    Accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
    'Accept-Encoding': 'gzip, deflate, br',
    Referer: referer,
  }).then((res) => {
    if (res.status < 200 || res.status >= 300) throw new Error(`upstream status ${res.status}`);
    const body = decodeBody(res.raw, res.headers['content-encoding']);
    const headerType = String(res.headers['content-type'] || '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    const sniffed = sniffImageType(body);
    const ct = headerType.startsWith('image/') ? headerType : sniffed;
    if (!ct) throw new Error('not an image');
    return { body, ct };
  });
}

function hashKey(url) {
  return crypto.createHash('sha1').update(url).digest('hex');
}

function createImageCache(options = {}) {
  const dir = options.dir || '';
  const diskEnabled = Boolean(dir);

  /** url -> { body, ct }，LRU（Map 插入顺序） */
  const memCache = new Map();
  let memBytes = 0;
  /** url -> Promise<{ body, ct, source }> */
  const pending = new Map();
  const prefetchQueue = [];
  const prefetchQueued = new Set();
  let prefetchRunning = 0;
  /** 预取只占部分槽位，保证浏览器正在等的首屏封面优先拿到连接 */
  const PREFETCH_CONCURRENCY = 4;

  let activeFetches = 0;
  const fetchWaiters = [];
  let writesSincePrune = 0;
  let pruneRunning = false;

  function memGet(url) {
    const hit = memCache.get(url);
    if (!hit) return null;
    memCache.delete(url);
    memCache.set(url, hit);
    return hit;
  }

  function memPut(url, entry) {
    const existing = memCache.get(url);
    if (existing) {
      memBytes -= existing.body.length;
      memCache.delete(url);
    }
    memCache.set(url, entry);
    memBytes += entry.body.length;
    while (memBytes > MEM_CACHE_MAX_BYTES || memCache.size > MEM_CACHE_MAX_ENTRIES) {
      const oldest = memCache.keys().next().value;
      if (oldest === undefined) break;
      const rec = memCache.get(oldest);
      memCache.delete(oldest);
      memBytes -= rec ? rec.body.length : 0;
    }
  }

  function pumpFetches() {
    while (activeFetches < MAX_FETCHES && fetchWaiters.length > 0) {
      let best = 0;
      for (let i = 1; i < fetchWaiters.length; i += 1) {
        if (fetchWaiters[i].prio < fetchWaiters[best].prio) best = i;
      }
      const job = fetchWaiters.splice(best, 1)[0];
      activeFetches += 1;
      fetchRemote(job.url, job.referer)
        .then(job.resolve, job.reject)
        .finally(() => {
          activeFetches -= 1;
          pumpFetches();
        });
    }
  }

  function limitedFetch(url, referer, prio) {
    return new Promise((resolve, reject) => {
      fetchWaiters.push({ url, referer, prio, resolve, reject });
      pumpFetches();
    });
  }

  async function readDisk(url) {
    if (!diskEnabled) return null;
    const key = hashKey(url);
    try {
      const body = await fsp.readFile(path.join(dir, `${key}.img`));
      if (!body.length) return null;
      let ct = '';
      try {
        const meta = JSON.parse(await fsp.readFile(path.join(dir, `${key}.json`), 'utf8'));
        ct = typeof meta.ct === 'string' ? meta.ct : '';
      } catch {
        // 缺少元数据时按文件头识别
      }
      if (!ct) ct = sniffImageType(body);
      if (!ct) return null;
      // 异步 touch 修改时间，供 LRU 清理判断
      const now = new Date();
      fsp.utimes(path.join(dir, `${key}.img`), now, now).catch(() => undefined);
      return { body, ct };
    } catch {
      return null;
    }
  }

  async function writeDisk(url, entry) {
    if (!diskEnabled) return;
    const key = hashKey(url);
    const binPath = path.join(dir, `${key}.img`);
    const metaPath = path.join(dir, `${key}.json`);
    const tmpPath = `${binPath}.${process.pid}.${Date.now().toString(36)}.tmp`;
    try {
      await fsp.writeFile(tmpPath, entry.body);
      await fsp.rename(tmpPath, binPath);
      await fsp.writeFile(metaPath, JSON.stringify({ url, ct: entry.ct, at: Date.now() }), 'utf8');
    } catch {
      fsp.unlink(tmpPath).catch(() => undefined);
      return;
    }
    writesSincePrune += 1;
    if (writesSincePrune >= PRUNE_EVERY_WRITES) {
      writesSincePrune = 0;
      void pruneDiskCache();
    }
  }

  async function pruneDiskCache() {
    if (!diskEnabled || pruneRunning) return;
    pruneRunning = true;
    try {
      const names = await fsp.readdir(dir);
      const stats = [];
      let total = 0;
      const now = Date.now();
      for (const name of names) {
        if (!name.endsWith('.img') && !name.endsWith('.json')) continue;
        const full = path.join(dir, name);
        try {
          const st = await fsp.stat(full);
          if (name.endsWith('.json')) {
            if (now - st.mtimeMs > DISK_CACHE_MAX_AGE_MS) fsp.unlink(full).catch(() => undefined);
            continue;
          }
          stats.push({ name, full, size: st.size, mtimeMs: st.mtimeMs });
          total += st.size;
        } catch {
          // 文件可能已被并发清理
        }
      }
      stats.sort((a, b) => a.mtimeMs - b.mtimeMs);
      for (const item of stats) {
        const expired = now - item.mtimeMs > DISK_CACHE_MAX_AGE_MS;
        if (!expired && total <= DISK_CACHE_MAX_BYTES) break;
        const key = item.name.slice(0, -4);
        try {
          const meta = JSON.parse(await fsp.readFile(path.join(dir, `${key}.json`), 'utf8'));
          if (meta && typeof meta.url === 'string') {
            const rec = memCache.get(meta.url);
            if (rec) {
              memCache.delete(meta.url);
              memBytes -= rec.body.length;
            }
          }
        } catch {
          // meta 不存在时忽略
        }
        try {
          await fsp.unlink(item.full);
          await fsp.unlink(path.join(dir, `${key}.json`));
        } catch {
          // ignore
        }
        total -= item.size;
      }
    } catch {
      // ignore prune errors
    } finally {
      pruneRunning = false;
    }
  }

  function loadOrFetch(url, referer, prio) {
    const mem = memGet(url);
    if (mem) return Promise.resolve({ body: mem.body, ct: mem.ct, source: 'mem' });
    const existing = pending.get(url);
    if (existing) return existing;
    const task = (async () => {
      const disk = await readDisk(url);
      if (disk) {
        memPut(url, disk);
        return { body: disk.body, ct: disk.ct, source: 'disk' };
      }
      const fetched = await limitedFetch(url, referer, prio);
      memPut(url, fetched);
      void writeDisk(url, fetched);
      return { body: fetched.body, ct: fetched.ct, source: 'net' };
    })().finally(() => {
      pending.delete(url);
    });
    pending.set(url, task);
    return task;
  }

  function defaultReferer(url) {
    try {
      return `${new URL(url).origin}/`;
    } catch {
      return '';
    }
  }

  function pumpPrefetch() {
    while (prefetchRunning < PREFETCH_CONCURRENCY && prefetchQueue.length > 0) {
      const url = prefetchQueue.shift();
      prefetchQueued.delete(url);
      if (memCache.has(url) || pending.has(url)) continue;
      prefetchRunning += 1;
      loadOrFetch(url, defaultReferer(url), 1)
        .catch(() => undefined)
        .finally(() => {
          prefetchRunning -= 1;
          pumpPrefetch();
        });
    }
  }

  function prefetch(urls) {
    if (!Array.isArray(urls)) return;
    for (const raw of urls) {
      if (typeof raw !== 'string' || !/^https?:\/\//i.test(raw)) continue;
      if (memCache.has(raw) || pending.has(raw) || prefetchQueued.has(raw)) continue;
      prefetchQueued.add(raw);
      prefetchQueue.push(raw);
    }
    // 队列过长时只保留前 160 个，避免异常调用堆积
    while (prefetchQueue.length > 160) {
      const dropped = prefetchQueue.pop();
      prefetchQueued.delete(dropped);
    }
    pumpPrefetch();
  }

  async function handle(req, res, reqUrl, corsHeaders) {
    const cors = typeof corsHeaders === 'function' ? corsHeaders : () => ({ 'Access-Control-Allow-Origin': '*' });
    let target;
    try {
      target = new URL(reqUrl.searchParams.get('url') || '');
    } catch {
      res.writeHead(400, cors({ 'Content-Type': 'text/plain; charset=utf-8' }));
      res.end('Invalid image url');
      return;
    }
    if (!/^https?:$/.test(target.protocol)) {
      res.writeHead(400, cors({ 'Content-Type': 'text/plain; charset=utf-8' }));
      res.end('Unsupported image protocol');
      return;
    }
    const referer = reqUrl.searchParams.get('referer') || defaultReferer(target.toString());
    try {
      const entry = await loadOrFetch(target.toString(), referer, 0);
      res.writeHead(
        200,
        cors({
          'Content-Type': entry.ct,
          'Content-Length': String(entry.body.length),
          // 封面地址基本不变，让浏览器也做长期缓存（叠加本地磁盘缓存）
          'Cache-Control': 'public, max-age=604800, immutable',
          'X-Starscreen-Cache': entry.source,
        })
      );
      res.end(req.method === 'HEAD' ? undefined : entry.body);
    } catch (err) {
      // 代理拉取失败（图床不可达 / 非图片响应）时回源 302，让 <img> 自行直连重试，避免控制台 502 噪音
      res.writeHead(302, cors({ Location: target.toString(), 'Cache-Control': 'no-store' }));
      res.end();
    }
  }

  if (diskEnabled) {
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch {
      // ignore mkdir errors; 缓存不可用时退化为纯内存
    }
  }

  return {
    handle,
    prefetch,
    getStats: () => ({ memEntries: memCache.size, memBytes, pending: pending.size, activeFetches }),
  };
}

module.exports = { createImageCache };
