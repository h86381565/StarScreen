'use strict';

const http = require('node:http');
const https = require('node:https');
const { URL } = require('node:url');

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
  maxSockets: 24,
  maxFreeSockets: 12,
  scheduling: 'lifo',
  timeout: 60000,
});
const httpsAgent = new https.Agent({
  keepAlive: true,
  keepAliveMsecs: 60000,
  maxSockets: 24,
  maxFreeSockets: 12,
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
        resolve({ response: upstream, finalUrl: parsed.toString() });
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

function createMediaProxy() {
  let port = 0;

  function mediaHeaders(referer) {
    return {
      'User-Agent': UA,
      Accept: '*/*',
      Referer: referer,
      'Accept-Encoding': 'identity',
    };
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
      res.end(JSON.stringify({ ok: true, port }));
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

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({
        port,
        baseUrl: `http://127.0.0.1:${port}`,
        server,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

module.exports = { createMediaProxy, rewritePlaylist, isPlaylist };
