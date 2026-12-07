'use strict';

// GreekSubs.net (formerly SubzTV): movies and series, incl. whole-season packs.
// Ported from the Kodi addon (resources/lib/providers/subztv.py).
// The site looks titles up by IMDb id, so no title matching is needed.

const { CookieJar, b64 } = require('../http');
const { htmlDecode } = require('../text');

const BASE = 'https://greeksubs.net/';

function secCode(page) {
  const m = page.match(/<input[^>]*(?:id=["']secCode["'][^>]*value=["']([^"']+)["']|value=["']([^"']+)["'][^>]*id=["']secCode["'])/i);
  return m ? m[1] || m[2] : '';
}

function parseRows(page, frame) {
  const tbody = page.match(/<tbody>([\s\S]*?)<\/tbody>/i);
  if (!tbody) return [];
  const out = [];
  for (const [, row] of tbody[1].matchAll(/<tr>([\s\S]*?)<\/tr>/gi)) {
    if (!row.includes('alt="el"')) continue;
    const token = row.match(/downloadMe\('([\w-]+)'/);
    const info = row.match(/<\/button><\/td>\s*<td><span[^>]*>([^<]+)<\/span><\/td>\s*<td>([^<]+)<\/td>/i);
    if (!token || !info) continue;
    const name = htmlDecode(info[2].trim());
    out.push({
      provider: 'greeksubs',
      id: b64.encode({ frame, token: token[1], name }),
      name,
      downloads: Number(info[1].replace(/\D/g, '')) || 0,
    });
  }
  return out;
}

async function search({ imdb, season, episode }) {
  const jar = new CookieJar();
  await jar.text(BASE); // prime the session cookie

  let frames;
  if (season == null) {
    const page = await jar.text(`${BASE}search/${encodeURIComponent(imdb)}`);
    const card = page.match(/<a[^>]*href="(https:\/\/greeksubs\.net\/view\/[^"]+)"/i);
    frames = [card ? card[1] : `${BASE}view/${imdb}`];
  } else {
    // Series: the show page links to episode pages and season packs.
    const show = await jar.text(`${BASE}view/${imdb}`);
    const links = [...show.matchAll(/href="([^"]+)"/g)].map((m) => htmlDecode(m[1])).filter((l) => /\/view\//i.test(l));
    const ep = new RegExp(`season-${season}-episode-${episode}(?!\\d)`, 'i');
    const pack = new RegExp(`season-${season}(?!\\d).*?(?:complete[-_]pack|season[-_]pack)`, 'i');
    frames = [links.find((l) => ep.test(l)), links.find((l) => pack.test(l))]
      .filter(Boolean)
      .map((l) => new URL(l, BASE).href);
  }

  const results = [];
  for (const frame of frames) {
    const page = await jar.text(frame);
    results.push(...parseRows(page, frame));
  }
  return results;
}

// The download is a two-step form: open the dll page (with a fresh session
// and security code from the frame page), then post it back.
async function download(id) {
  const { frame, token, name } = b64.decodeJson(id);
  if (!frame.startsWith(BASE)) throw new Error('bad frame');
  const jar = new CookieJar();
  await jar.text(BASE); // fresh session cookie
  const page = await jar.text(frame);
  const code = secCode(page);
  if (!code) throw new Error('GreekSubs: no security code on page');

  const dll = `${BASE}dll/${token}/0/${code}`;
  const init = await jar.text(dll, { headers: { Referer: frame } });
  const uid = (init.match(/<input[^>]*name=["']uid["'][^>]*value=["']([^"']*)["']/i) ||
    init.match(/<input[^>]*value=["']([^"']*)["'][^>]*name=["']uid["']/i) || [])[1] ||
    (frame.match(/\/view\/([^/]+)\//) || [])[1] || '';
  const output = (init.match(/<input[^>]*name=["']output["'][^>]*value=["']([^"']*)["']/i) ||
    init.match(/<input[^>]*value=["']([^"']*)["'][^>]*name=["']output["']/i) || [])[1] || `${name}.srt`;

  const res = await jar.request(dll, {
    method: 'POST',
    headers: { Referer: dll, Origin: BASE.replace(/\/$/, ''), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ langcode: 'el', uid, output: htmlDecode(output).toLowerCase(), dll: '1' }).toString(),
  });
  if (!res.ok) throw new Error(`GreekSubs download HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

module.exports = { search, download, parseRows, secCode, needsImdb: true };
