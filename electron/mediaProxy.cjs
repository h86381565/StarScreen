'use strict';

const http = require('node:http');
const https = require('node:https');
const { URL } = require('node:url');
const { createImageCache } = require('./imageCache.cjs');

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MAX_REDIRECTS = 5;
const MAX_PLAYLIST_BYTES = 8 * 1024 * 1024;
const PLAYLIST_CACHE_TTL = 3000;
const PLAYLIST_CACHE_MAX = 64;
const UPSTREAM_TIMEOUT = 30000;

/**
 * 长连接 Agent：HLS 分片按顺序高频请求同一 CDN，复用 TCP + TLS 会话可省掉
 * 每个分片数百毫秒到数秒的握手开销（慢速网络下尤为明显）。
 */
const httpAgent = new http.Agent({
  keepAlive: true,
  keepAliveMsecs: 60000,
  maxSockets: 48,
  maxFreeSockets: 24,
  scheduling: 'lifo',
  timeout: 60000,
});
const httpsAgent = new https.Agent({
  keepAlive: true,
  keepAliveMsecs: 60000,
  maxSockets: 48,
  maxFreeSockets: 24,
  scheduling: 'lifo',
  maxCachedSessions: 100,
  timeout: 60000,
});

/** 播放列表（m3u8）短缓存：详情页预热、播放器首帧、重试共用同一份响应 */
const playlistCache = new Map();
/** 同一播放列表的并发请求合并（详情页预热与播放器同时请求时只打一次上游） */
const inflightPlaylists = new Map();

function cacheGet(key) {
  const hit = playlistCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > PLAYLIST_CACHE_TTL) {
    playlistCache.delete(key);
    return null;
  }
  return hit;
}

function cacheSet(key, value) {
  if (playlistCache.size >= PLAYLIST_CACHE_MAX) {
    const oldest = playlistCache.keys().next().value;
    if (oldest !== undefined) playlistCache.delete(oldest);
  }
  playlistCache.set(key, value);
}

function corsHeaders(extra = {}) {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': '*',
    'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges, Content-Type, X-Starscreen-Cache',
    ...extra,
  };
}

function resolveUrl(input, base) {
  try {
    return new URL(input, base).toString();
  } catch {
    return input;
  }
}

function isPlaylist(url, contentType) {
  return /mpegurl/i.test(contentType || '') || /\.m3u8(\?|#|$)/i.test(url || '');
}

function buildLocalUrl(port, target, referer) {
  return `http://127.0.0.1:${port}/media?url=${encodeURIComponent(target)}&referer=${encodeURIComponent(referer || '')}`;
}

function rewritePlaylist(text, baseUrl, referer, port) {
  return text
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/g, (_m, uri) => {
          return `URI="${buildLocalUrl(port, resolveUrl(uri, baseUrl), referer)}"`;
        });
      }
      return buildLocalUrl(port, resolveUrl(trimmed, baseUrl), referer);
    })
    .join('\n');
}

function openUpstream(urlStr, { method = 'GET', headers = {}, redirects = 0 } = {}) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(urlStr);
    } catch {
      reject(new Error('无效的播放地址'));
      return;
    }
    const isHttps = parsed.protocol === 'https:';
    const mod = isHttps ? https : parsed.protocol === 'http:' ? http : null;
    if (!mod) {
      reject(new Error('不支持的播放协议'));
      return;
    }
    const req = mod.request(
      parsed,
      {
        method,
        headers,
        agent: isHttps ? httpsAgent : httpAgent,
        timeout: UPSTREAM_TIMEOUT,
      },
      (upstream) => {
        const status = upstream.statusCode || 502;
        if ([301, 302, 303, 307, 308].includes(status) && upstream.headers.location && redirects < MAX_REDIRECTS) {
          upstream.resume();
          let next;
          try {
            next = new URL(upstream.headers.location, parsed).toString();
          } catch {
            reject(new Error('上游重定向地址无效'));
            return;
          }
          openUpstream(next, { method, headers, redirects: redirects + 1 }).then(resolve, reject);
          return;
        }
        resolve({ response: upstream, finalUrl: parsed.toString(), req });
      }
    );
    req.on('socket', (socket) => {
      if (typeof socket.setNoDelay === 'function') socket.setNoDelay(true);
    });
    req.on('timeout', () => req.destroy(new Error('上游媒体响应超时')));
    req.on('error', reject);
    req.end();
  });
}

function bufferStream(upstream, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    upstream.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        upstream.destroy();
        reject(new Error('Playlist too large'));
        return;
      }
      chunks.push(chunk);
    });
    upstream.on('error', reject);
    upstream.on('end', () => resolve(Buffer.concat(chunks)));
  });
}

function createMediaProxy(options = {}) {
  let port = 0;
  const imageCache = createImageCache({ dir: options.imageCacheDir || '' });

  function mediaHeaders(referer) {
    return {
      'User-Agent': UA,
      Accept: '*/*',
      Referer: referer,
      'Accept-Encoding': 'identity',
    };
  }

  /* ---------------- 分片并行预取缓存 ----------------
   * 免费采集源 CDN 普遍对单连接限速（实测约 0.2~0.3 MB/s，部分传媒类小站仅 10~40 KB/s），
   * 与片源码率接近时串行拉分片必然周期性卡顿；提高并发可线性放大聚合带宽
   * （实测 8 路并发约 90~105 KB/s，已能覆盖 1000kb 档位约 60 KB/s 的码率）。
   * 拿到媒体播放列表后直接并行预取接下来若干个 .ts/.m4s 分片并缓存，同时向
   * 正在等待的播放器流式回传已到达的数据（tee），把“等整片下完”变成“边下边播 + 预取领先”。
   */
  /** 预取并发：慢速小站总带宽有限（实测约 100 KB/s），4 路即可跑满且每路更快完成；
   *  快 CDN（每连接 > 140 KB/s）按实测自适应上调到 10 路，进一步提高聚合带宽 */
  const PREFETCH_CONCURRENCY_MIN = 6;
  const PREFETCH_CONCURRENCY_MAX = 12;
  const PREFETCH_CONCURRENCY_FAST_KBPS = 140;
  const PREFETCH_AHEAD_VOD = 14;
  const PREFETCH_AHEAD_LIVE = 3;
  /** 跳转（快进/快退）后紧随其后的若干分片也走多连接分段下载，尽快把缓冲垫起来 */
  const PREFETCH_AHEAD_FAST = 2;
  /** 多连接分块并行下载：首批并发请求的块大小 */
  const FAST_RANGE_BLOCK = 96 * 1024;
  /** 单个分片最多切成几段并发下载 */
  const FAST_RANGE_PARTS = 4;
  /** 超出首批块范围后的剩余部分，每段目标大小（用于决定切几段） */
  const FAST_RANGE_UNIT = 128 * 1024;
  const SEGMENT_CACHE_MAX_BYTES = 128 * 1024 * 1024;
  const SEGMENT_CACHE_MAX_ENTRIES = 160;
  const SEGMENT_CACHE_TTL = 5 * 60 * 1000;
  const SEGMENT_MAX_BYTES = 64 * 1024 * 1024;
  const PLAYLIST_IDLE_MS = 10 * 60 * 1000;
  const SEGMENT_RETRY_COOLDOWN = 15000;
  const KEY_CACHE_TTL = 10 * 60 * 1000;
  const KEY_CACHE_MAX = 32;

  /** url -> { state:'loading'|'ready'|'error', at, seq, body, contentType, status, waiters, req, resp, plKey, promise } */
  const segmentCache = new Map();
  let segmentCacheBytes = 0;
  let segmentSeq = 0;
  /** playlist key -> { key, segments, referer, live, cursor, activeAt, queued } */
  const playlists = new Map();
  /** 分片 url -> { pl, index } */
  const segmentOwner = new Map();
  let activePlaylistKey = '';
  const prefetchQueue = [];
  let prefetchRunning = 0;
  let prefetchConcurrency = PREFETCH_CONCURRENCY_MIN;
  /** 最近几个预取分片的每连接速度（KB/s），用于自适应调整预取并发 */
  const recentSegSpeeds = [];
  /** 已确认不支持 Range 请求的 CDN 主机：后续紧急分片直接走单连接，避免无畏的分段请求 */
  const noRangeHosts = new Set();
  function hostOf(url) {
    try {
      return new URL(url).host;
    } catch {
      return '';
    }
  }

  /** 预取失败的分片冷却表：url -> 可再次预取的时间戳，避免坏分片被无限重试 */
  const segmentFailures = new Map();
  /** AES-128 密钥缓存：url -> { at, status, body, contentType } */
  const keyCache = new Map();
  const keyInflight = new Map();

  /** 预取 AES-128 密钥（key.key 只有 16 字节，但上游 TTFB 可达数秒，实时请求会拖慢起播/解密） */
  function prefetchKey(url, referer) {
    if (!url || !/^https?:/i.test(url)) return;
    const hit = keyCache.get(url);
    if (hit && Date.now() - hit.at < KEY_CACHE_TTL) return;
    if (keyInflight.has(url)) return;
    const task = openUpstream(url, { headers: mediaHeaders(referer) })
      .then(async (result) => {
        const upstream = result.response;
        const status = upstream.statusCode || 502;
        if (status < 200 || status >= 300 || upstream.headers['content-encoding']) {
          upstream.resume();
          return;
        }
        const body = await bufferStream(upstream, 64 * 1024);
        if (!body || body.length === 0 || body.length > 64 * 1024) return;
        keyCache.set(url, {
          at: Date.now(),
          status,
          body,
          contentType: String(upstream.headers['content-type'] || 'application/octet-stream'),
        });
        while (keyCache.size > KEY_CACHE_MAX) {
          const oldest = keyCache.keys().next().value;
          if (oldest === undefined) break;
          keyCache.delete(oldest);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        keyInflight.delete(url);
      });
    keyInflight.set(url, task);
  }

  function guessSegmentType(url) {
    const path = String(url).split('?')[0].split('#')[0];
    const ext = (path.split('.').pop() || '').toLowerCase();
    if (ext === 'ts') return 'video/mp2t';
    if (ext === 'm4s' || ext === 'mp4' || ext === 'm4v') return 'video/iso.segment';
    if (ext === 'aac') return 'audio/aac';
    if (ext === 'webm') return 'video/webm';
    return 'application/octet-stream';
  }

  function removeSegment(url, rec) {
    const current = segmentCache.get(url);
    if (current !== rec) return;
    if (rec.state === 'ready' && rec.body) segmentCacheBytes = Math.max(0, segmentCacheBytes - rec.body.length);
    segmentCache.delete(url);
  }

  function evictSegments() {
    if (segmentCacheBytes <= SEGMENT_CACHE_MAX_BYTES && segmentCache.size <= SEGMENT_CACHE_MAX_ENTRIES) return;
    const ready = [];
    for (const rec of segmentCache.values()) {
      if (rec.state === 'ready') ready.push(rec);
    }
    ready.sort((a, b) => a.seq - b.seq);
    for (const rec of ready) {
      if (segmentCacheBytes <= SEGMENT_CACHE_MAX_BYTES && segmentCache.size <= SEGMENT_CACHE_MAX_ENTRIES) break;
      removeSegment(rec.url, rec);
    }
  }

  /** 分片数据块：计入缓存统计并实时回传给正在等待的播放器（tee 边下边播） */
  function emitChunk(rec, chunk) {
    if (rec.aborted || !chunk || chunk.length === 0) return;
    rec.received += chunk.length;
    rec.chunks.push(chunk);
    for (const client of rec.clients) {
      try {
        if (!client.writableEnded && !client.destroyed) client.write(chunk);
      } catch {
        // 客户端已断开，忽略；上游继续下载用于缓存
      }
    }
  }

  /** 分片下载完成：标记就绪、回收缓存，并按单连接速度自适应调整预取并发 */
  function finishSegment(rec, body) {
    rec.body = body;
    rec.chunks = null;
    rec.state = 'ready';
    rec.at = Date.now();
    rec.seq = ++segmentSeq;
    segmentCacheBytes += body.length;
    evictSegments();
    if (rec.prefetched && body.length > 4096) {
      const speedKBs = body.length / Math.max(1, Date.now() - rec.startedAt);
      recentSegSpeeds.push(speedKBs);
      if (recentSegSpeeds.length > 6) recentSegSpeeds.shift();
      if (recentSegSpeeds.length >= 3) {
        const avg = recentSegSpeeds.reduce((sum, v) => sum + v, 0) / recentSegSpeeds.length;
        prefetchConcurrency = avg >= PREFETCH_CONCURRENCY_FAST_KBPS ? PREFETCH_CONCURRENCY_MAX : PREFETCH_CONCURRENCY_MIN;
      }
    }
  }

  /** 单连接整片下载：预取 / 起播 / 上游不支持 Range 时的回退路径 */
  async function consumeSingle(rec, upstream, url) {
    if (rec.aborted) {
      upstream.resume();
      throw new Error('prefetch aborted');
    }
    const status = upstream.statusCode || 502;
    const ct = String(upstream.headers['content-type'] || '');
    if (status < 200 || status >= 300 || upstream.headers['content-encoding']) {
      upstream.resume();
      throw new Error(`upstream status ${status}`);
    }
    // 部分 CDN 对 .ts 返回 application/octet-stream，保持上游类型；无类型时按扩展名猜
    rec.contentType = ct && !/octet-stream/i.test(ct) ? ct : guessSegmentType(url);
    rec.status = status;
    await new Promise((resolveBody, rejectBody) => {
      upstream.on('data', (chunk) => {
        if (rec.aborted) return;
        if (rec.received + chunk.length > SEGMENT_MAX_BYTES) {
          upstream.destroy();
          rejectBody(new Error('segment too large'));
          return;
        }
        emitChunk(rec, chunk);
      });
      upstream.on('error', rejectBody);
      upstream.on('end', () => resolveBody(null));
    });
    if (rec.aborted) throw new Error('prefetch aborted');
    finishSegment(rec, Buffer.concat(rec.chunks, rec.received));
  }

  /**
   * 多连接分块并行下载（免探测）：采集站 CDN 普遍限制单连接速度（实测 40~100 KB/s），
   * 但并发连接可叠加带宽。用于播放器正在等待的紧急分片（起播首片、快进/快退落点及其后 2 片）：
   * 同时发出 4 个 96KB 的 Range 请求，首个响应头里的 Content-Range 即给出分片总长度，
   * 若分片更大则把剩余字节再切成若干段并发拉取；各块按字节顺序边到边回传给播放器（tee）
   * 并按序合并。实测慢源大分片 16.6s -> 4s、300KB 分片 3~5s -> 1.4~2s。
   * 上游不支持 Range（返回 200 / 异常状态）且尚未输出数据时，由外层回退单连接整片下载。
   */
  function consumeStriped(rec, url, referer) {
    const P = FAST_RANGE_PARTS;
    const BLOCK = FAST_RANGE_BLOCK;
    return new Promise((resolve, reject) => {
      let total = 0;
      let tailStarted = false;
      let nextOut = 0;
      let pending = 0;
      let done = false;
      const ready = [];

      const destroyParts = () => {
        for (const handle of rec.rangedHandles) {
          try {
            if (handle.req) handle.req.destroy();
          } catch {
            // ignore
          }
          try {
            if (handle.resp) handle.resp.destroy();
          } catch {
            // ignore
          }
        }
        rec.rangedHandles.clear();
      };
      const fail = (err) => {
        if (done) return;
        done = true;
        destroyParts();
        reject(err);
      };
      const finish = () => {
        if (done) return;
        done = true;
        destroyParts();
        finishSegment(rec, Buffer.concat(rec.chunks, rec.received));
        resolve();
      };
      const flush = () => {
        let progressed = true;
        while (progressed && !done) {
          progressed = false;
          for (let i = 0; i < ready.length; i += 1) {
            const part = ready[i];
            if (part.end < nextOut) {
              ready.splice(i, 1);
              progressed = true;
              break;
            }
            if (part.start <= nextOut) {
              ready.splice(i, 1);
              const buf = part.start < nextOut ? part.buf.subarray(nextOut - part.start) : part.buf;
              nextOut = part.end + 1;
              emitChunk(rec, buf);
              progressed = true;
              break;
            }
          }
        }
      };
      const startTail = () => {
        if (tailStarted || done) return;
        tailStarted = true;
        const tailStart = P * BLOCK;
        if (tailStart >= total) return;
        const rest = total - tailStart;
        const n = Math.max(1, Math.min(P, Math.ceil(rest / FAST_RANGE_UNIT)));
        for (let i = 0; i < n; i += 1) {
          const a = tailStart + Math.floor((rest * i) / n);
          const b = tailStart + Math.floor((rest * (i + 1)) / n) - 1;
          requestPart(a, b);
        }
      };
      const settle = () => {
        if (done) return;
        if (rec.aborted) {
          fail(new Error('prefetch aborted'));
          return;
        }
        if (total > 0 && nextOut >= total) {
          finish();
          return;
        }
        if (pending > 0) return;
        if (total > 0 && !tailStarted) {
          startTail();
          if (pending > 0) return;
        }
        fail(new Error('range download incomplete'));
      };
      const requestPart = (start, end) => {
        pending += 1;
        const handle = { req: null, resp: null };
        openUpstream(url, { headers: { ...mediaHeaders(referer), Range: `bytes=${start}-${end}` } })
          .then(async (result) => {
            handle.req = result.req;
            handle.resp = result.response;
            const upstream = result.response;
            if (done || rec.aborted) {
              upstream.resume();
              return;
            }
            rec.rangedHandles.add(handle);
            if (!rec.contentType) rec.contentType = guessSegmentType(url);
            const st = upstream.statusCode || 0;
            if (st === 200) {
              // 上游忽略 Range 返回整片：标记该站不支持分段，由外层回退单连接
              noRangeHosts.add(hostOf(url));
              upstream.resume();
              throw new Error('range unsupported');
            }
            if (st === 416) {
              // 请求的块已越过文件末尾（分片比首批 6 块更小）：忽略，等待其余块完成
              upstream.resume();
              return;
            }
            const mm = String(upstream.headers['content-range'] || '').match(/bytes\s+(\d+)-(\d+)\/(\d+)/i);
            if (st !== 206 || !mm || Number(mm[1]) !== start) {
              upstream.resume();
              throw new Error(`range part status ${st}`);
            }
            const gotEnd = Number(mm[2]);
            const gotTotal = Number(mm[3]);
            if (gotTotal > 0 && total === 0) {
              total = gotTotal;
              startTail();
            }
            const realEnd = Math.min(gotEnd, total > 0 ? total - 1 : gotEnd);
            const need = realEnd - start + 1;
            const buf = await bufferStream(upstream, need + 1024);
            if (buf.length < need) throw new Error('range part short');
            ready.push({ start, end: realEnd, buf: buf.length > need ? buf.subarray(0, need) : buf });
            flush();
          })
          .catch((err) => {
            if (!done) fail(err);
          })
          .finally(() => {
            rec.rangedHandles.delete(handle);
            pending -= 1;
            if (!done) settle();
          });
      };

      for (let i = 0; i < P; i += 1) requestPart(i * BLOCK, (i + 1) * BLOCK - 1);
    });
  }

  /**
   * 拉取并缓存单个分片；并发请求复用同一记录（rec.promise）。返回 rec。
   * opts.fast=true 表示播放器正在等待该分片（起播首片 / 快进落点），
   * 优先尝试多连接 Range 分段下载；上游不支持 Range 时自动回退单连接整片下载。
   */
  function ensureSegment(url, referer, plKey, opts = {}) {
    const existing = segmentCache.get(url);
    if (existing) {
      if (existing.state === 'ready' && Date.now() - existing.at <= SEGMENT_CACHE_TTL) {
        existing.seq = ++segmentSeq;
        return existing;
      }
      if (existing.state === 'loading') return existing;
      removeSegment(url, existing);
    }
    segmentFailures.delete(url);

    const rec = {
      url,
      plKey: plKey || '',
      state: 'loading',
      at: Date.now(),
      seq: ++segmentSeq,
      body: null,
      chunks: [],
      received: 0,
      clients: new Set(),
      contentType: '',
      status: 200,
      req: null,
      resp: null,
      aborted: false,
      clientWait: 0,
      startedAt: Date.now(),
      prefetched: false,
      ranged: false,
      rangedHandles: new Set(),
      promise: null,
    };
    rec.promise = new Promise((resolve, reject) => {
      const run = async () => {
        if (opts.fast && !noRangeHosts.has(hostOf(url))) {
          try {
            rec.ranged = true;
            rec.status = 200;
            await consumeStriped(rec, url, referer);
            return;
          } catch (err) {
            if (rec.aborted) throw err;
            // 已向播放器输出过部分数据则不能重下整片（会重复字节），直接报错让 hls.js 重试
            if (rec.received > 0) throw err;
            // 尚未输出任何数据（如上游不支持 Range）：记录并回退单连接整片下载
            noRangeHosts.add(hostOf(url));
            for (const handle of rec.rangedHandles) {
              try {
                if (handle.req) handle.req.destroy();
              } catch {
                // ignore
              }
              try {
                if (handle.resp) handle.resp.destroy();
              } catch {
                // ignore
              }
            }
            rec.rangedHandles.clear();
            rec.chunks = [];
            rec.received = 0;
            rec.ranged = false;
            rec.status = 200;
            rec.contentType = '';
          }
        }
        const result = await openUpstream(url, { headers: mediaHeaders(referer) });
        rec.req = result.req;
        rec.resp = result.response;
        await consumeSingle(rec, result.response, url);
      };
      run().then(
        () => resolve(rec),
        (err) => {
          rec.state = 'error';
          rec.chunks = null;
          removeSegment(url, rec);
          reject(err);
        }
      );
    });
    rec.promise.catch(() => undefined);
    segmentCache.set(url, rec);
    return rec;
  }

  function abortSegment(rec) {
    rec.aborted = true;
    try {
      if (rec.req) rec.req.destroy(new Error('prefetch aborted'));
    } catch {
      // ignore
    }
    try {
      if (rec.resp) rec.resp.destroy(new Error('prefetch aborted'));
    } catch {
      // ignore
    }
    if (rec.rangedHandles && rec.rangedHandles.size > 0) {
      for (const handle of rec.rangedHandles) {
        try {
          if (handle.req) handle.req.destroy(new Error('prefetch aborted'));
        } catch {
          // ignore
        }
        try {
          if (handle.resp) handle.resp.destroy(new Error('prefetch aborted'));
        } catch {
          // ignore
        }
      }
      rec.rangedHandles.clear();
    }
  }

  function pumpPrefetch() {
    while (prefetchRunning < prefetchConcurrency && prefetchQueue.length > 0) {
      let best = 0;
      for (let i = 1; i < prefetchQueue.length; i += 1) {
        if (prefetchQueue[i].prio < prefetchQueue[best].prio) best = i;
      }
      const task = prefetchQueue.splice(best, 1)[0];
      const pl = task.pl;
      pl.queued.delete(task.index);
      if (pl.key !== activePlaylistKey) continue;
      if (task.index < pl.cursor) continue;
      const cached = segmentCache.get(pl.segments[task.index]);
      if (cached && (cached.state === 'ready' || cached.state === 'loading')) continue;
      const failedUntil = segmentFailures.get(task.url);
      if (failedUntil && failedUntil > Date.now()) continue;
      prefetchRunning += 1;
      const rec = ensureSegment(task.url, pl.referer, pl.key, { fast: !!task.fast });
      rec.prefetched = true;
      rec.promise
        .then(() => {
          prefetchRunning -= 1;
          scheduleAhead(pl);
        })
        .catch(() => {
          if (!rec.aborted) {
            if (segmentFailures.size > 300) segmentFailures.clear();
            segmentFailures.set(task.url, Date.now() + SEGMENT_RETRY_COOLDOWN);
          }
          prefetchRunning -= 1;
          scheduleAhead(pl);
        });
    }
  }

  function scheduleAhead(pl) {
    if (!pl || pl.key !== activePlaylistKey) return;
    const ahead = pl.live ? PREFETCH_AHEAD_LIVE : PREFETCH_AHEAD_VOD;
    const first = Math.max(0, pl.cursor + 1);
    const last = Math.min(pl.segments.length - 1, pl.cursor + ahead);
    for (let i = first; i <= last; i += 1) {
      if (pl.queued.has(i)) continue;
      const url = pl.segments[i];
      const cached = segmentCache.get(url);
      if (cached && (cached.state === 'ready' || cached.state === 'loading')) continue;
      const failedUntil = segmentFailures.get(url);
      if (failedUntil && failedUntil > Date.now()) continue;
      pl.queued.add(i);
      prefetchQueue.push({ pl, index: i, url, prio: i, fast: !pl.live && i <= (pl.fastUntil || -1) });
    }
    pumpPrefetch();
  }

  function prunePlaylists() {
    const now = Date.now();
    for (const [key, pl] of playlists) {
      if (key === activePlaylistKey) continue;
      if (now - pl.activeAt < PLAYLIST_IDLE_MS) continue;
      for (const url of pl.segments) {
        const owner = segmentOwner.get(url);
        if (owner && owner.pl === pl) segmentOwner.delete(url);
      }
      playlists.delete(key);
    }
  }

  function activatePlaylist(pl) {
    if (activePlaylistKey !== pl.key) {
      // 丢弃其他（旧）播放列表还在排队/下载中的预取任务，避免切换剧集或清晰度后继续占用带宽
      for (let i = prefetchQueue.length - 1; i >= 0; i -= 1) {
        if (prefetchQueue[i].pl !== pl) {
          prefetchQueue[i].pl.queued.delete(prefetchQueue[i].index);
          prefetchQueue.splice(i, 1);
        }
      }
      for (const rec of [...segmentCache.values()]) {
        if (rec.state === 'loading' && rec.plKey !== pl.key && rec.clientWait === 0) {
          abortSegment(rec);
          if (segmentCache.get(rec.url) === rec) segmentCache.delete(rec.url);
        }
      }
      activePlaylistKey = pl.key;
      prunePlaylists();
    }
    pl.activeAt = Date.now();
    scheduleAhead(pl);
  }

  /**
   * 快进 / 快退后调用：丢弃旧位置排队中的预取任务，并中止仍在下载的旧位置分片，
   * 立即把并发连接与带宽让给新位置（否则旧位置的预取会占用名额数秒，拖慢落点起播）。
   */
  function cancelForJump(pl) {
    const ahead = pl.live ? PREFETCH_AHEAD_LIVE : PREFETCH_AHEAD_VOD;
    const keepLo = pl.cursor + 1;
    const keepHi = pl.cursor + ahead;
    for (let i = prefetchQueue.length - 1; i >= 0; i -= 1) {
      const task = prefetchQueue[i];
      if (task.pl !== pl) continue;
      if (task.index >= keepLo && task.index <= keepHi) continue;
      pl.queued.delete(task.index);
      prefetchQueue.splice(i, 1);
    }
    for (const rec of [...segmentCache.values()]) {
      if (rec.state !== 'loading' || rec.plKey !== pl.key || rec.clientWait > 0) continue;
      const owner = segmentOwner.get(rec.url);
      if (!owner || owner.pl !== pl) continue;
      if (owner.index >= keepLo && owner.index <= keepHi) continue;
      abortSegment(rec);
      // 未完成的在途分片直接移出缓存，后续需要时重新发起；其 promise 结算时会归还并发名额
      if (segmentCache.get(rec.url) === rec) segmentCache.delete(rec.url);
    }
  }

  /** 播放器已取走第 index 个分片，清理比它更早、不会再被用到的缓存 */
  function trimBehind(pl, beforeIndex) {
    const end = Math.min(beforeIndex, pl.segments.length);
    for (let i = 0; i < end; i += 1) {
      const url = pl.segments[i];
      const rec = segmentCache.get(url);
      if (rec && rec.state === 'ready' && rec.plKey === pl.key) removeSegment(url, rec);
    }
  }

  function parsePlaylistSegments(text, baseUrl) {
    const segments = [];
    let live = true;
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      if (line.startsWith('#')) {
        if (line.startsWith('#EXT-X-ENDLIST')) live = false;
        continue;
      }
      segments.push(resolveUrl(line, baseUrl));
    }
    return { segments, live };
  }

  /** 注册媒体播放列表（提取分片清单并建立 分片URL -> 所属列表/序号 的映射） */
  function registerPlaylist(key, text, finalUrl, referer) {
    // 主播放列表（多清晰度索引）不预取；等播放器选中具体子列表后再注册
    if (/#EXT-X-STREAM-INF|#EXT-X-I-FRAME-STREAM-INF/i.test(text)) return null;
    // 字节范围分片 / 重复 URL 分片依赖 Range 语义，跳过预取，走原始透传
    if (/#EXT-X-BYTERANGE/i.test(text)) return null;
    const { segments, live } = parsePlaylistSegments(text, finalUrl);
    if (segments.length === 0) return null;
    // 注意：部分采集站生成的列表末尾会重复拼接片尾（同一 URL 出现多次），
    // 不能因此放弃整个列表的预取；同一 URL 仅绑定首次出现的序号。
    const prev = playlists.get(key);
    let inheritedCursor = -1;
    if (prev) {
      // 直播列表刷新时尽量沿用当前播放位置
      if (prev.live && prev.cursor >= 0) {
        const idx = segments.indexOf(prev.segments[prev.cursor]);
        if (idx >= 0) inheritedCursor = idx;
      }
      for (const url of prev.segments) {
        const owner = segmentOwner.get(url);
        if (owner && owner.pl === prev) segmentOwner.delete(url);
      }
      for (let i = prefetchQueue.length - 1; i >= 0; i -= 1) {
        if (prefetchQueue[i].pl === prev) prefetchQueue.splice(i, 1);
      }
    }
    const pl = {
      key,
      segments,
      referer,
      live,
      cursor: inheritedCursor,
      activeAt: Date.now(),
      queued: new Set(),
      /** 该序号及以内的后续分片优先走多连接分段下载（快进落点起立即垫高缓冲） */
      fastUntil: -1,
    };
    playlists.set(key, pl);
    segments.forEach((url, index) => {
      if (!segmentOwner.has(url)) segmentOwner.set(url, { pl, index });
    });
    // 预取列表内出现的 AES-128 密钥（片头广告段可能是 NONE，正片段为 AES-128）
    try {
      const keyRe = /#EXT-X-KEY:[^\r\n]*?URI="([^"]+)"/g;
      let km;
      while ((km = keyRe.exec(text)) !== null) {
        prefetchKey(resolveUrl(km[1], finalUrl), referer);
      }
    } catch {
      // ignore malformed KEY lines
    }
    return pl;
  }

  async function serveSegment(req, res, target, referer) {
    const owner = segmentOwner.get(target);
    if (!owner) return false;
    const pl = owner.pl;
    // 列表末尾重复拼接的分片 URL 绑定在首次出现的序号上；播放到片尾重复段时
    // 不要因此把 cursor 拉回开头，否则会重新预取已播放过的分片
    if (pl.cursor !== owner.index && owner.index >= pl.cursor - 6) {
      const prevCursor = pl.cursor;
      // 一次跳超过 2 个分片（含续播从片头跳到中段）视为快进 / 快退：
      // 旧位置的预取全部作废，立即为新位置预取并优先走多连接分段下载
      const jumped = prevCursor >= 0 ? Math.abs(owner.index - prevCursor) > 2 : owner.index > 2;
      pl.cursor = owner.index;
      if (jumped) {
        pl.fastUntil = owner.index + PREFETCH_AHEAD_FAST;
        cancelForJump(pl);
        trimBehind(pl, owner.index - 6);
      } else if (prevCursor < 0) {
        pl.fastUntil = Math.max(pl.fastUntil, owner.index + 1);
      }
      for (let i = prefetchQueue.length - 1; i >= 0; i -= 1) {
        const task = prefetchQueue[i];
        if (task.pl === pl && task.index < pl.cursor) {
          pl.queued.delete(task.index);
          prefetchQueue.splice(i, 1);
        }
      }
    }
    activatePlaylist(pl);
    // 播放器正在等待的分片（落点 / 起播首片）直接走多连接分段下载
    const rec = ensureSegment(target, referer, pl.key, { fast: !pl.live });
    rec.clientWait += 1;
    let client = null;
    let clientCounted = true;
    try {
      if (rec.state === 'ready' && rec.body) {
        trimBehind(pl, owner.index - 6);
        if (!res.writableEnded && !res.destroyed) {
          res.writeHead(rec.status || 200, corsHeaders({
            'Content-Type': rec.contentType || guessSegmentType(target),
            'Content-Length': String(rec.body.length),
            'Cache-Control': 'no-store',
            'X-Starscreen-Cache': 'segment',
          }));
          res.end(rec.body);
        }
        return true;
      }
      // 分片还在下载：立即回传响应头与已到达的数据，后续块边下边转发（tee），
      // 播放器无需等整片（慢速 CDN 单连接 10~20 KB/s 时整片要 8~17 秒）下载完才开始解码
      res.writeHead(rec.status || 200, corsHeaders({
        'Content-Type': rec.contentType || guessSegmentType(target),
        'Cache-Control': 'no-store',
        'X-Starscreen-Cache': 'stream',
      }));
      for (const chunk of rec.chunks || []) {
        if (res.writableEnded || res.destroyed) break;
        res.write(chunk);
      }
      client = res;
      rec.clients.add(client);
      const onClose = () => {
        rec.clients.delete(client);
        // 播放器提前断开（如快进时 hls.js 中止旧分片请求）：立即归还等待计数，
        // 若该分片不是预取任务且已不在当前预取窗口内，则中止上游下载，把带宽让给新位置
        if (!res.writableEnded && clientCounted) {
          clientCounted = false;
          rec.clientWait = Math.max(0, rec.clientWait - 1);
          if (rec.state === 'loading' && !rec.prefetched && rec.clientWait === 0) {
            const recOwner = segmentOwner.get(rec.url);
            const recPl = recOwner && recOwner.pl;
            const ahead = recPl ? (recPl.live ? PREFETCH_AHEAD_LIVE : PREFETCH_AHEAD_VOD) : 0;
            const inWindow =
              recPl && recPl.key === activePlaylistKey && recOwner.index >= recPl.cursor && recOwner.index <= recPl.cursor + ahead;
            if (!inWindow) {
              abortSegment(rec);
              if (segmentCache.get(rec.url) === rec) segmentCache.delete(rec.url);
            }
          }
        }
      };
      res.once('close', onClose);
      await rec.promise;
      rec.clients.delete(client);
      res.removeListener('close', onClose);
      trimBehind(pl, owner.index - 6);
      if (!res.writableEnded && !res.destroyed) res.end();
    } catch (err) {
      if (client) rec.clients.delete(client);
      if (!res.headersSent) {
        res.writeHead(502, corsHeaders({ 'Content-Type': 'text/plain; charset=utf-8' }));
        res.end(`Upstream segment error: ${err && err.message ? err.message : 'unknown'}`);
      } else if (!res.writableEnded) {
        res.destroy();
      }
    } finally {
      if (clientCounted) rec.clientWait = Math.max(0, rec.clientWait - 1);
    }
    return true;
  }


  /**
   * 拉取并重写一个 m3u8 播放列表（带缓存与并发合并）。
   * 返回值：{ status, contentType, body } ；若上游返回的不是 m3u8 返回 null。
   */
  async function loadPlaylist(targetUrl, referer, cacheKey) {
    const result = await openUpstream(targetUrl, { headers: mediaHeaders(referer) });
    const upstream = result.response;
    const status = upstream.statusCode || 502;
    const contentType = String(upstream.headers['content-type'] || '');
    if (status < 200 || status >= 300 || upstream.headers['content-encoding']) {
      upstream.resume();
      return null;
    }
    const raw = await bufferStream(upstream, MAX_PLAYLIST_BYTES);
    const text = raw.toString('utf8');
    if (!text.trimStart().startsWith('#EXTM3U')) return null;
    const rewritten = Buffer.from(rewritePlaylist(text, result.finalUrl, referer, port), 'utf8');
    const entry = { at: Date.now(), status, contentType: 'application/vnd.apple.mpegurl; charset=utf-8', body: rewritten };
    if (cacheKey) cacheSet(cacheKey, entry);
    if (result.finalUrl !== targetUrl) cacheSet(`${result.finalUrl}#${referer}`, entry);
    const pl = registerPlaylist(cacheKey || `${targetUrl}#${referer}`, text, result.finalUrl, referer);
    if (pl) activatePlaylist(pl);
    return entry;
  }

  function sendEntry(res, entry, cacheState) {
    res.writeHead(
      entry.status,
      corsHeaders({
        'Content-Type': entry.contentType,
        'Content-Length': String(entry.body.length),
        'Cache-Control': 'no-store',
        'X-Starscreen-Cache': cacheState,
      })
    );
    res.end(entry.body);
  }

  async function handle(req, res) {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders());
      res.end();
      return;
    }
    if (reqUrl.pathname === '/ping') {
      res.writeHead(200, corsHeaders({ 'Content-Type': 'application/json; charset=utf-8' }));
      res.end(JSON.stringify({ ok: true, port, ...imageCache.getStats() }));
      return;
    }
    if (reqUrl.pathname === '/img') {
      await imageCache.handle(req, res, reqUrl, corsHeaders);
      return;
    }
    if (reqUrl.pathname !== '/media') {
      res.writeHead(404, corsHeaders({ 'Content-Type': 'text/plain; charset=utf-8' }));
      res.end('Not Found');
      return;
    }

    let target;
    try {
      target = new URL(reqUrl.searchParams.get('url') || '');
    } catch {
      res.writeHead(400, corsHeaders({ 'Content-Type': 'text/plain; charset=utf-8' }));
      res.end('Invalid url');
      return;
    }
    if (!/^https?:$/.test(target.protocol)) {
      res.writeHead(400, corsHeaders({ 'Content-Type': 'text/plain; charset=utf-8' }));
      res.end('Unsupported protocol');
      return;
    }
    if ((target.hostname === '127.0.0.1' || target.hostname === 'localhost') && Number(target.port) === port) {
      res.writeHead(400, corsHeaders({ 'Content-Type': 'text/plain; charset=utf-8' }));
      res.end('Proxy loop detected');
      return;
    }

    let referer = reqUrl.searchParams.get('referer') || '';
    if (!referer) referer = `${target.origin}/`;

    const method = req.method === 'HEAD' ? 'HEAD' : 'GET';
    const cacheKey = method === 'GET' ? `${target.toString()}#${referer}` : '';

    // 1) m3u8 播放列表：短缓存 + 并发合并
    if (cacheKey && isPlaylist(target.toString(), '')) {
      const hit = cacheGet(cacheKey);
      if (hit) {
        sendEntry(res, hit, 'hit');
        return;
      }
      let pending = inflightPlaylists.get(cacheKey);
      if (!pending) {
        pending = loadPlaylist(target.toString(), referer, cacheKey).finally(() => {
          inflightPlaylists.delete(cacheKey);
        });
        inflightPlaylists.set(cacheKey, pending);
      }
      try {
        const entry = await pending;
        if (entry) {
          sendEntry(res, entry, 'miss');
          return;
        }
        // 上游返回的不是 m3u8：继续走下方通用转发流程（重新请求并流式返回）
      } catch (err) {
        res.writeHead(502, corsHeaders({ 'Content-Type': 'text/plain; charset=utf-8' }));
        res.end(`Upstream error: ${err && err.message ? err.message : 'unknown'}`);
        return;
      }
    }

    // 1.4) AES-128 密钥：命中预取缓存直接返回，避免实时请求上游拖慢解密与起播
    if (method === 'GET') {
      const keyHit = keyCache.get(target.toString());
      if (keyHit && Date.now() - keyHit.at < KEY_CACHE_TTL) {
        res.writeHead(keyHit.status || 200, corsHeaders({
          'Content-Type': keyHit.contentType,
          'Content-Length': String(keyHit.body.length),
          'Cache-Control': 'no-store',
          'X-Starscreen-Cache': 'key',
        }));
        res.end(keyHit.body);
        return;
      }
    }

    // 1.5) 已登记播放列表的分片：走并行预取缓存（已预取的分片即刻返回）
    if (method === 'GET' && !req.headers.range && segmentOwner.has(target.toString())) {
      const handled = await serveSegment(req, res, target.toString(), referer);
      if (handled) return;
    }

    // 2) 通用媒体 / 无扩展名的播放列表转发
    const upstreamHeaders = mediaHeaders(referer);
    if (req.headers.range) upstreamHeaders.Range = String(req.headers.range);

    let result;
    try {
      result = await openUpstream(target.toString(), { method, headers: upstreamHeaders });
    } catch (err) {
      res.writeHead(502, corsHeaders({ 'Content-Type': 'text/plain; charset=utf-8' }));
      res.end(`Upstream error: ${err && err.message ? err.message : 'unknown'}`);
      return;
    }

    const upstream = result.response;
    const status = upstream.statusCode || 502;
    const contentType = String(upstream.headers['content-type'] || '');
    const wantsPlaylist = isPlaylist(result.finalUrl, contentType);

    // 无扩展名但内容为 m3u8 的地址（或 HEAD 探测）：缓冲后重写
    if (wantsPlaylist && status >= 200 && status < 300) {
      const onClientClose = () => {
        if (!res.writableEnded) upstream.destroy();
      };
      res.on('close', onClientClose);
      let raw;
      try {
        raw = await bufferStream(upstream, MAX_PLAYLIST_BYTES);
      } catch (err) {
        res.removeListener('close', onClientClose);
        if (!res.headersSent) {
          res.writeHead(502, corsHeaders({ 'Content-Type': 'text/plain; charset=utf-8' }));
          res.end(`Upstream stream error: ${err && err.message ? err.message : 'unknown'}`);
        } else if (!res.writableEnded) {
          res.destroy();
        }
        return;
      }
      res.removeListener('close', onClientClose);
      const text = raw.toString('utf8');
      if (!text.trimStart().startsWith('#EXTM3U')) {
        res.writeHead(status, corsHeaders({ 'Content-Type': contentType || 'text/plain; charset=utf-8' }));
        res.end(raw);
        return;
      }
      const rewritten = Buffer.from(rewritePlaylist(text, result.finalUrl, referer, port), 'utf8');
      const entry = { at: Date.now(), status, contentType: 'application/vnd.apple.mpegurl; charset=utf-8', body: rewritten };
      if (cacheKey) {
        cacheSet(cacheKey, entry);
        if (result.finalUrl !== target.toString()) cacheSet(`${result.finalUrl}#${referer}`, entry);
      }
      const pl = registerPlaylist(cacheKey || `${target.toString()}#${referer}`, text, result.finalUrl, referer);
      if (pl) activatePlaylist(pl);
      sendEntry(res, entry, 'miss');
      return;
    }

    const outHeaders = corsHeaders();
    for (const key of [
      'content-type',
      'content-length',
      'content-range',
      'accept-ranges',
      'last-modified',
      'etag',
      'cache-control',
    ]) {
      if (upstream.headers[key]) outHeaders[key] = upstream.headers[key];
    }
    if (!outHeaders['content-type']) {
      const ext = (target.pathname.split('.').pop() || '').toLowerCase();
      const guess = {
        ts: 'video/mp2t',
        aac: 'audio/aac',
        mp4: 'video/mp4',
        m4s: 'video/iso.segment',
        m4v: 'video/mp4',
        webm: 'video/webm',
        key: 'application/octet-stream',
        jpg: 'image/jpeg',
        png: 'image/png',
        webp: 'image/webp',
      };
      outHeaders['content-type'] = guess[ext] || 'application/octet-stream';
    }
    res.writeHead(status, outHeaders);
    if (typeof res.flushHeaders === 'function') res.flushHeaders();
    if (method === 'HEAD') {
      upstream.resume();
      res.end();
      return;
    }
    upstream.pipe(res);
    res.on('close', () => {
      if (!res.writableEnded) upstream.destroy();
    });
    upstream.on('error', () => {
      if (!res.writableEnded) res.destroy();
    });
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      if (!res.headersSent) {
        res.writeHead(500, corsHeaders({ 'Content-Type': 'text/plain; charset=utf-8' }));
        res.end(`Proxy error: ${err && err.message ? err.message : 'unknown'}`);
      } else if (!res.writableEnded) {
        res.end();
      }
    });
  });
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 70000;

  /**
   * 优先使用固定端口段（47831-47835）：端口跨启动不变时，Chromium 对
   * /img?url=… 的 HTTP 磁盘缓存可跨启动命中；被占用则顺延，最后回退随机端口。
   */
  const PORT_CANDIDATES = [47831, 47832, 47833, 47834, 47835];
  return (async () => {
    for (const candidate of [...PORT_CANDIDATES, 0]) {
      try {
        await new Promise((resolveListen, rejectListen) => {
          const onError = (err) => {
            server.removeListener('listening', onListening);
            rejectListen(err);
          };
          const onListening = () => {
            server.removeListener('error', onError);
            resolveListen();
          };
          server.once('error', onError);
          server.once('listening', onListening);
          server.listen(candidate, '127.0.0.1');
        });
        const addr = server.address();
        port = typeof addr === 'object' && addr ? addr.port : 0;
        return {
          port,
          baseUrl: `http://127.0.0.1:${port}`,
          server,
          prefetchImages: (urls) => imageCache.prefetch(urls),
          imageStats: () => imageCache.getStats(),
          close: () => new Promise((done) => server.close(() => done())),
        };
      } catch {
        // 端口被占用，继续尝试下一个
      }
    }
    throw new Error('无法启动本地媒体代理：没有可用端口');
  })();
}

module.exports = { createMediaProxy, rewritePlaylist, isPlaylist };
