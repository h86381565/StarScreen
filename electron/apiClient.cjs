'use strict';

const http = require('node:http');
const https = require('node:https');
const dns = require('node:dns');
const zlib = require('node:zlib');
const iconv = require('iconv-lite');

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const DEFAULT_TIMEOUT = 15000;
const MAX_BYTES = 30 * 1024 * 1024;
const MAX_REDIRECTS = 5;
/** 瞬断后同方式重试的间隔 */
const RETRY_DELAY = 260;
/** 多 IP 轮询时单个地址的连接上限与最多尝试地址数（Cloudflare 前置域名部分节点会被重置） */
const PIN_TIMEOUT = 8000;
const PIN_MAX_ADDRS = 4;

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

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 发起单次 HTTP 请求（不跟随重定向、不做重试）。
 * 返回 { ok, status, body, finalUrl } / { ok:false, status, error, transient, timedOut } / { redirect }
 */
function requestOnce(urlStr, { timeout, extraHeaders, pinned }) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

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
    const reqOptions = {
      method: 'GET',
      agent: pinned ? false : parsed.protocol === 'https:' ? httpsAgent : httpAgent,
      headers: {
        'User-Agent': UA,
        Accept: 'application/json, text/plain, */*',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        'Accept-Encoding': 'gzip, deflate, br',
        ...extraHeaders,
      },
      timeout,
    };
    if (pinned) {
      // 指定地址直连，但 SNI / 证书校验仍按原域名进行
      reqOptions.lookup = (_hostname, lookupOptions, cb) => {
        if (lookupOptions && lookupOptions.all) cb(null, [pinned]);
        else cb(null, pinned.address, pinned.family);
      };
    }

    const req = mod.request(parsed, reqOptions, (res) => {
      const status = res.statusCode || 0;
      if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
        res.resume();
        try {
          finish({ ok: false, status, redirect: new URL(res.headers.location, parsed).toString() });
        } catch {
          finish({ ok: false, status, error: '接口重定向地址无效' });
        }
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
    });

    req.on('timeout', () => {
      const err = new Error('接口请求超时');
      err.code = 'ETIMEDOUT';
      req.destroy(err);
    });
    req.on('error', (err) => {
      if (settled) return;
      const raw = `${(err && err.code) || ''} ${(err && err.message) || ''}`;
      const timedOut = /接口请求超时|ETIMEDOUT/i.test(raw);
      let message = err && err.message ? err.message : '网络请求失败';
      if (aborted) message = '接口响应数据过大';
      else if (/ENOTFOUND|EAI_AGAIN/i.test(raw)) message = '无法解析接口域名，请检查网络或切换数据源';
      else if (/ECONNREFUSED/i.test(raw)) message = '接口拒绝连接，请稍后重试或切换数据源';
      else if (/ECONNRESET|socket hang up/i.test(raw)) message = '连接被重置，请稍后重试或切换数据源';
      else if (/certificate|self signed|SSL|TLS/i.test(raw)) message = '接口证书校验失败，请切换数据源';
      const transient =
        !aborted && /ECONNRESET|socket hang up|socket disconnected|ETIMEDOUT|EPIPE|接口请求超时/i.test(raw);
      finish({ ok: false, status: 0, error: message, transient, timedOut });
    });
    req.end();
  });
}

/**
 * 多 IP 轮询：部分站点（如挂在 Cloudflare 后的采集接口）DNS 会返回多个边缘 IP，
 * 其中个别 IP 在特定网络下会被重置（ECONNRESET）。逐地址直连重试，任一可用即返回。
 */
async function tryResolvedIps(urlStr, opts) {
  let parsed;
  try {
    parsed = new URL(urlStr);
  } catch {
    return null;
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')) return null;

  let addrs;
  try {
    addrs = await dns.promises.lookup(host, { all: true, verbatim: true });
  } catch {
    return null;
  }
  if (!Array.isArray(addrs) || addrs.length < 2) return null;

  const seen = new Set();
  let tried = 0;
  let last = null;
  for (const item of addrs) {
    if (!item || !item.address) continue;
    const family = item.family || (item.address.includes(':') ? 6 : 4);
    const key = `${item.address}/${family}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (++tried > PIN_MAX_ADDRS) break;

    const result = await requestOnce(urlStr, {
      ...opts,
      timeout: Math.min(opts.timeout, PIN_TIMEOUT),
      pinned: { address: item.address, family },
    });
    if (result.ok || result.redirect || !result.transient) return result;
    last = result;
  }
  return last;
}

/**
 * Fetch a remote text resource (MacCMS JSON API) from the main process, bypassing renderer CORS.
 * 网络瞬断（连接被重置 / 偶发超时）自动重试，并在域名解析出多个 IP 时逐地址轮询。
 */
async function fetchText(url, options = {}) {
  const timeout = Math.min(Math.max(Number(options.timeout) || DEFAULT_TIMEOUT, 3000), 30000);
  const extraHeaders = options.headers && typeof options.headers === 'object' ? options.headers : {};
  const opts = { timeout, extraHeaders };

  let currentUrl = String(url || '');
  let redirectsLeft = MAX_REDIRECTS;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let r = await requestOnce(currentUrl, opts);

    // 非超时的瞬断：间隔 260ms 原样重试一次（复用连接被对端关闭等场景）
    if (r.transient && !r.timedOut) {
      await delay(RETRY_DELAY);
      r = await requestOnce(currentUrl, opts);
    }
    // 仍失败：按 DNS 解析出的多个地址逐个直连
    if (r.transient) {
      const pinned = await tryResolvedIps(currentUrl, opts);
      if (pinned) r = pinned;
    }

    if (r.redirect) {
      if (redirectsLeft <= 0) return { ok: false, status: r.status || 0, error: '接口重定向次数过多' };
      currentUrl = r.redirect;
      redirectsLeft -= 1;
      continue;
    }
    if (r.error) return { ok: false, status: r.status || 0, error: r.error };
    return { ok: r.ok, status: r.status, body: r.body, finalUrl: r.finalUrl || currentUrl };
  }
  return { ok: false, status: 0, error: '接口重定向次数过多' };
}

module.exports = { fetchText };
