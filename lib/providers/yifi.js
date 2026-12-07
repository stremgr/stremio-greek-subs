'use strict';

// YIFY Subtitles: movies only, looked up by IMDb id.
// Ported from the Kodi addon (resources/lib/providers/yifi.py).

const { getText, getBuffer, b64 } = require('../http');
const { stripTags, htmlDecode } = require('../text');

const LIST = 'https://yifysubtitles.org/';
const FILES = 'https://yifysubtitles.ch/'; // the file endpoint the Kodi addon uses

const absolute = (base, href) => (/^https?:/i.test(href) ? href : base.replace(/\/$/, '') + '/' + href.replace(/^\//, ''));

function parseRows(page) {
  const out = [];
  for (const [row] of page.matchAll(/<tr[^>]*data-id="\d+"[^>]*>[\s\S]*?<\/tr>/gi)) {
    if (!row.toLowerCase().includes('greek')) continue;
    const a = row.match(/<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!a) continue;
    const name = stripTags(a[2]).replace(/subtitle/gi, '').trim();
    out.push({ provider: 'yifi', id: b64.encode(htmlDecode(a[1])), name, downloads: 0 });
  }
  return out;
}

async function search({ imdb, season }) {
  if (season != null) return [];
  return parseRows(await getText(`${LIST}movie-imdb/${imdb}`));
}

// The subtitle page holds the zip link; resolved only when actually chosen.
async function download(id) {
  const href = b64.decode(id);
  if (!/^\/?[\w\-/.%]+$/.test(href) && !href.startsWith(LIST)) throw new Error('bad id');
  const page = await getText(absolute(LIST, href));
  const m = page.match(/<a[^>]*class="[^"]*download-subtitle[^"]*"[^>]*href="([^"]+)"/i) ||
    page.match(/<a[^>]*href="([^"]+)"[^>]*class="[^"]*download-subtitle[^"]*"/i);
  if (!m) throw new Error('YIFY: no download link');
  const url = absolute(FILES, new URL(htmlDecode(m[1]), LIST).pathname);
  const referer = url.replace('/subtitle/', '/subtitles/').replace(/\.zip$/, '');
  return (await getBuffer(url, { headers: { Referer: referer } })).buffer;
}

module.exports = { search, download, parseRows, needsImdb: true };
