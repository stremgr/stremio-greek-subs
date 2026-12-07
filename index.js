'use strict';

// Stremio subtitles addon for Subtitles.gr. Plain Node HTTP server that speaks
// the Stremio addon protocol (no SDK needed):
//   GET /manifest.json
//   GET /subtitles/{type}/{id}.json
//   GET /subtitles/{type}/{id}/{extra}.json   extra = filename=...&videoHash=...
//   GET /sub/{provider}/{id}.srt?f=<video filename>&s=<season>&e=<episode>

const http = require('http');
const { manifest, findSubtitles, getSubtitleFile, parseExtra } = require('./lib/addon');

const PORT = Number(process.env.PORT || 7000);
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/+$/, '');

function baseUrl(req) {
  if (PUBLIC_URL) return PUBLIC_URL;
  const proto = (req.headers['x-forwarded-proto'] || '').split(',')[0] || 'http';
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  return `${proto}://${host}`;
}

function send(res, status, body, type = 'application/json; charset=utf-8', maxAge = 0) {
  res.writeHead(status, {
    'Content-Type': type,
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': '*',
    'Cache-Control': maxAge ? `public, max-age=${maxAge}` : 'no-cache',
  });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function landing(req) {
  const url = `${baseUrl(req)}/manifest.json`;
  const stremio = url.replace(/^https?:\/\//, 'stremio://');
  return `<!doctype html><html lang="el"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${manifest.name} – Stremio addon</title>
<style>body{font-family:system-ui,sans-serif;max-width:560px;margin:3rem auto;padding:0 1rem;line-height:1.5}
a.btn{display:inline-block;background:#7b5bf5;color:#fff;padding:.7rem 1.2rem;border-radius:8px;text-decoration:none}
code{background:#f2f2f2;padding:.15rem .35rem;border-radius:4px;word-break:break-all}</style></head><body>
<h1>${manifest.name}</h1><p>${manifest.description}</p>
<p><a class="btn" href="${stremio}">Install in Stremio</a></p>
<p>Ή επικόλλησε στην αναζήτηση addons του Stremio:<br><code>${url}</code></p></body></html>`;
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') return send(res, 204, '');
  // HEAD is used by uptime monitors (e.g. UptimeRobot); answer it like GET.
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'Method not allowed' });

  const url = new URL(req.url, 'http://local');
  const path = url.pathname;

  try {
    if (path === '/' || path === '/configure') {
      return send(res, 200, landing(req), 'text/html; charset=utf-8');
    }

    if (path === '/manifest.json') return send(res, 200, manifest, undefined, 3600);

    let m = path.match(/^\/subtitles\/(movie|series)\/([^/]+?)(?:\/([^/]+))?\.json$/);
    if (m) {
      const [, type, rawId, rawExtra] = m;
      const id = decodeURIComponent(rawId);
      const extra = parseExtra(rawExtra ? decodeURIComponent(rawExtra) : '');
      const subtitles = await findSubtitles(type, id, extra, baseUrl(req));
      console.log(`[search] ${type} ${id} file="${extra.filename || ''}" -> ${subtitles.length} results`);
      return send(res, 200, { subtitles, cacheMaxAge: subtitles.length ? 6 * 3600 : 1800 }, undefined, 1800);
    }

    m = path.match(/^\/sub\/([a-z]+)\/([A-Za-z0-9_-]+)\.srt$/);
    if (m) {
      const s = url.searchParams.get('s');
      const e = url.searchParams.get('e');
      const text = await getSubtitleFile(m[1], m[2], {
        filename: url.searchParams.get('f') || '',
        season: s ? Number(s) : null,
        episode: e ? Number(e) : null,
      });
      return send(res, 200, text, 'application/x-subrip; charset=utf-8', 86400);
    }

    if (path === '/health') return send(res, 200, { ok: true });

    return send(res, 404, { error: 'Not found' });
  } catch (err) {
    console.error(`[error] ${req.url}: ${err.message}`);
    if (path.startsWith('/subtitles/')) return send(res, 200, { subtitles: [] });
    return send(res, err.status || 502, { error: err.message });
  }
});

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`${manifest.name} addon listening on http://127.0.0.1:${PORT}/manifest.json`);
  });
}

module.exports = { server };
