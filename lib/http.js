'use strict';

// Small fetch helpers. Node 18+ ships fetch, so no HTTP library is needed.

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const TIMEOUT = Number(process.env.HTTP_TIMEOUT_MS || 15000);

function request(url, { headers = {}, redirect = 'follow', timeout = TIMEOUT, method = 'GET', body } = {}) {
  return fetch(url, {
    method,
    body,
    redirect,
    signal: AbortSignal.timeout(timeout),
    headers: {
      'User-Agent': UA,
      'Accept-Language': 'el-GR,el;q=0.9,en;q=0.8',
      ...headers,
    },
  });
}

async function getBuffer(url, opts) {
  const res = await request(url, opts);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return { buffer: Buffer.from(await res.arrayBuffer()), url: res.url, res };
}

async function getJson(url, opts) {
  const res = await request(url, opts);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function retry(fn, tries = 3, delay = 700) {
  let error;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn(i);
    } catch (e) {
      error = e;
      if (i < tries - 1) await sleep(delay);
    }
  }
  throw error;
}

async function getText(url, opts) {
  const { buffer } = await getBuffer(url, opts);
  return buffer.toString('utf8');
}

// Minimal cookie jar: enough for sites that need a PHP session cookie.
class CookieJar {
  constructor() { this.cookies = new Map(); }
  store(res) {
    const list = typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : (res.headers.get('set-cookie') || '').split(/,(?=\s*[^;=]+=)/);
    for (const c of list) {
      const m = c.match(/^\s*([^=;]+)=([^;]*)/);
      if (m) this.cookies.set(m[1].trim(), m[2]);
    }
  }
  header() { return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '); }
  async request(url, opts = {}) {
    const headers = { ...(opts.headers || {}) };
    if (this.cookies.size) headers.Cookie = this.header();
    const res = await request(url, { ...opts, headers });
    this.store(res);
    return res;
  }
  async text(url, opts) {
    const res = await this.request(url, opts);
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return Buffer.from(await res.arrayBuffer()).toString('utf8');
  }
}

// IDs that carry a URL or small JSON payload, safe to put in a URL path.
const b64 = {
  encode: (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url'),
  decode: (s) => Buffer.from(s, 'base64url').toString('utf8'),
  decodeJson: (s) => JSON.parse(Buffer.from(s, 'base64url').toString('utf8')),
};

// Runs fn over items with limited concurrency.
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const n = i++;
      out[n] = await fn(items[n], n);
    }
  });
  await Promise.all(workers);
  return out;
}

module.exports = { request, getBuffer, getText, getJson, retry, sleep, UA, CookieJar, b64, mapLimit };
