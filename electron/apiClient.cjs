'use strict';

const http = require('node:http');
const https = require('node:https');
const zlib = require('node:zlib');
const iconv = require('iconv-lite');

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const DEFAULT_TIMEOUT = 15000;
const MAX_BYTES = 30 * 1024 * 1024;
const MAX_REDIRECTS = 5;

/** 复用连接：首页/搜索/详情会连续访问同一采集接口，省去重复的 TCP + TLS 握手 */
const httpAgent = new http.Agent({ keepAlive: true, keepAliveMsecs: 60000, maxSockets: 16, maxFreeSockets: 8, scheduling: 'lifo', timeout: 60000 });
const httpsAgent = new https.Agent({
  keepAlive: true,
  keepAliveMsecs: 60000,
  maxSockets: 16,
  maxFreeSockets: 8,
  scheduling: 'lifo',
  maxCachedSessions: 100,
  timeout: 60000,
});

function normalizeCharset(label) {
  const c = String(label || '').trim().toLowerCase().replace(/["']/g, '');
  if (!c) return '';
  if (c === 'gb2312' || c === 'gbk' || c === 'gb_2312' || c === 'gb_2312-80') return 'gbk';
  if (c === 'utf8') return 'utf-8';
  return c;
}

function detectCharset(buffer, contentType) {
  const fromHeader = /charset\s*=\s*([^\s;]+)/i.exec(contentType || '');
  if (fromHeader) {
    const cs = normalizeCharset(fromHeader[1]);
    if (cs) return cs;
  }
  const head = buffer.subarray(0, 2048).toString('latin1');
  const fromMeta =
    /<meta[^>]+charset\s*=\s*["']?\s*([a-z0-9_-]+)/i.exec(head) ||
    /<\?xml[^>]+encoding\s*=\s*["']([a-z0-9_-]+)/i.exec(head);
  if (fromMeta) {
    const cs = normalizeCharset(fromMeta[1]);
    if (cs) return cs;
  }
  return 'utf-8';
}

function decodeBody(buffer, contentType) {
  const charset = detectCharset(buffer, contentType);
  if (charset === 'utf-8') return buffer.toString('utf8');
  try {
    if (!iconv.encodingExists(charset)) return buffer.toString('utf8');
    return iconv.decode(buffer, charset);
  } catch {
    return buffer.toString('utf8');
  }
}

/**
 * Fetch a remote text resource (MacCMS JSON API) from the main process, bypassing renderer CORS.
 */
function fetchText(url, options = {}) {
  const timeout = Math.min(Math.max(Number(options.timeout) || DEFAULT_TIMEOUT, 3000), 30000);
  const extraHeaders = options.headers && typeof options.headers === 'object' ? options.headers : {};

  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const start = (urlStr, redirectsLeft) => {
      let parsed;
      try {
        parsed = new URL(urlStr);
      } catch {
        finish({ ok: false, status: 0, error: '接口地址格式无效' });
        return;
      }
      if (!/^https?:$/.test(parsed.protocol)) {
        finish({ ok: false, status: 0, error: '仅支持 HTTP/HTTPS 接口' });
        return;
      }

      const mod = parsed.protocol === 'https:' ? https : http;
      let aborted = false;
      const req = mod.request(
        parsed,
        {
          method: 'GET',
          agent: parsed.protocol === 'https:' ? httpsAgent : httpAgent,
          headers: {
            'User-Agent': UA,
            Accept: 'application/json, text/plain, */*',
            'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
            'Accept-Encoding': 'gzip, deflate, br',
            ...extraHeaders,
          },
          timeout,
        },
        (res) => {
          const status = res.statusCode || 0;
          if ([301, 302, 303, 307, 308].includes(status) && res.headers.location && redirectsLeft > 0) {
            res.resume();
            let nextUrl;
            try {
              nextUrl = new URL(res.headers.location, parsed).toString();
            } catch {
              finish({ ok: false, status, error: '接口重定向地址无效' });
              return;
            }
            start(nextUrl, redirectsLeft - 1);
            return;
          }

          const encoding = String(res.headers['content-encoding'] || '').toLowerCase();
          let stream = res;
          if (encoding === 'gzip') stream = res.pipe(zlib.createGunzip());
          else if (encoding === 'deflate') stream = res.pipe(zlib.createInflate());
          else if (encoding === 'br') stream = res.pipe(zlib.createBrotliDecompress());

          const chunks = [];
          let size = 0;

          stream.on('data', (chunk) => {
            size += chunk.length;
            if (size > MAX_BYTES) {
              aborted = true;
              req.destroy();
              res.destroy();
              return;
            }
            chunks.push(chunk);
          });
          stream.on('error', (err) => {
            finish({
              ok: false,
              status,
              error: aborted ? '接口响应数据过大' : `响应解压失败：${err.message || 'unknown'}`,
            });
          });
          stream.on('end', () => {
            if (aborted) return;
            const buffer = Buffer.concat(chunks);
            const contentType = String(res.headers['content-type'] || '');
            finish({
              ok: status >= 200 && status < 300,
              status,
              body: decodeBody(buffer, contentType),
              finalUrl: parsed.toString(),
            });
          });
        }
      );

      req.on('timeout', () => {
        req.destroy(new Error('接口请求超时'));
      });
      req.on('error', (err) => {
        let message = err && err.message ? err.message : '网络请求失败';
        if (aborted) message = '接口响应数据过大';
        else if (/ENOTFOUND|EAI_AGAIN/i.test(message)) message = '无法解析接口域名，请检查网络或切换数据源';
        else if (/ECONNREFUSED/i.test(message)) message = '接口拒绝连接，请稍后重试或切换数据源';
        else if (/ECONNRESET|socket hang up/i.test(message)) message = '连接被重置，请稍后重试或切换数据源';
        else if (/certificate|self signed|SSL|TLS/i.test(message)) message = '接口证书校验失败，请切换数据源';
        finish({ ok: false, status: 0, error: message });
      });
      req.end();
    };

    start(String(url || ''), MAX_REDIRECTS);
  });
}

module.exports = { fetchText };
