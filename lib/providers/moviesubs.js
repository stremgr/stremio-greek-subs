'use strict';

// Moviesubtitles.org: movies only. Plain http, because the site's certificate
// is self-signed and its own pages link over http.
// Ported from the Kodi addon (resources/lib/providers/moviesubs.py).

const { request, getText, getBuffer } = require('../http');
const { stripTags, htmlDecode } = require('../text');

const BASE = 'http://www.moviesubtitles.org/';

const wordSet = (t) => new Set(String(t).toLowerCase().replace(/[^a-z0-9 ]/g, '').split(/\s+/).filter(Boolean));

function parseMoviePage(page, lang = 'gr') {
  const out = [];
  for (const [, id, body] of page.matchAll(/<a href="\/subtitle-(\d+)\.html"[^>]*>([\s\S]*?)<\/a>/gi)) {
    if (!body.includes(`flags/${lang}.gif`)) continue;
    const b = body.match(/<b>([\s\S]*?)<\/b>/i);
    if (!b) continue;
    const dl = body.match(/downloads\.png[\s\S]{0,200}?<td[^>]*>\s*(\d+)\s*<\/td>/i);
    out.push({ provider: 'moviesubs', id, name: stripTags(b[1]), downloads: dl ? Number(dl[1]) : 0 });
  }
  return out;
}

async function search({ title, year, season }) {
  if (season != null || !year) return [];
  // The search answers GET; it may reply 500 but still carry the results.
  const res = await request(`${BASE}search.php?${new URLSearchParams({ q: title })}`, { headers: { Referer: BASE } });
  const page = Buffer.from(await res.arrayBuffer()).toString('utf8');

  const wanted = wordSet(title);
  let movie = null;
  for (const [, href, name, y] of page.matchAll(/<a href="\/(movie-\d+[^"]*)">([^<]+?)\s*\((\d{4})\)<\/a>/gi)) {
    const have = wordSet(htmlDecode(name));
    if (Number(y) === Number(year) && [...wanted].every((w) => have.has(w))) { movie = href; break; }
  }
  if (!movie) return [];
  return parseMoviePage(await getText(BASE + movie));
}

async function download(id) {
  if (!/^\d+$/.test(id)) throw new Error('bad id');
  const subUrl = `${BASE}subtitle-${id}.html`;
  const page = await getText(subUrl, { headers: { Referer: subUrl } });
  const wait = page.match(/href="(download-\d+\.html)"/i);
  if (!wait) throw new Error('Moviesubtitles: no download link');
  return (await getBuffer(BASE + wait[1], { headers: { Referer: subUrl } })).buffer;
}

module.exports = { search, download, parseMoviePage };
