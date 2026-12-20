'use strict';

const http = require('node:http');
const https = require('node:https');
const { URL } = require('node:url');

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MAX_REDIRECTS = 5;
const MAX_PLAYLIST_BYTES = 8 * 1024 * 1024;

function corsHeaders(extra = {}) {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': '*',
    'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges, Content-Type',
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
    const mod = parsed.protocol === 'https:' ? https : parsed.protocol === 'http:' ? http : null;
    if (!mod) {
      reject(new Error('不支持的播放协议'));
      return;
    }
    const req = mod.request(parsed, { method, headers, timeout: 20000 }, (upstream) => {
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
    });
    req.on('timeout', () => req.destroy(new Error('上游媒体响应超时')));
    req.on('error', reject);
    req.end();
  });
}

function createMediaProxy() {
  let port = 0;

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
    const upstreamHeaders = {
      'User-Agent': UA,
      Accept: '*/*',
      Referer: referer,
      'Accept-Encoding': 'identity',
    };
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

    if (wantsPlaylist && status >= 200 && status < 300) {
      const chunks = [];
      let size = 0;
      let tooBig = false;
      upstream.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_PLAYLIST_BYTES) {
          tooBig = true;
          upstream.destroy();
          return;
        }
        chunks.push(chunk);
      });
      upstream.on('error', () => {
        if (!res.headersSent) {
          res.writeHead(502, corsHeaders({ 'Content-Type': 'text/plain; charset=utf-8' }));
          res.end('Upstream stream error');
        } else {
          res.destroy();
        }
      });
      upstream.on('end', () => {
        if (tooBig) {
          if (!res.headersSent) {
            res.writeHead(502, corsHeaders({ 'Content-Type': 'text/plain; charset=utf-8' }));
            res.end('Playlist too large');
          }
          return;
        }
        const raw = Buffer.concat(chunks);
        const text = raw.toString('utf8');
        if (!text.trimStart().startsWith('#EXTM3U')) {
          res.writeHead(status, corsHeaders({ 'Content-Type': contentType || 'text/plain; charset=utf-8' }));
          res.end(raw);
          return;
        }
        const rewritten = Buffer.from(rewritePlaylist(text, result.finalUrl, referer, port), 'utf8');
        res.writeHead(
          status,
          corsHeaders({
            'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
            'Content-Length': String(rewritten.length),
            'Cache-Control': 'no-store',
          })
        );
        res.end(rewritten);
      });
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
