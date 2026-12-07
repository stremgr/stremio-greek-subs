'use strict';

// TVsubtitles.net (Greek mirror gr.tvsubtitles.net): series only.
// Ported from the Kodi addon (resources/lib/providers/tvsubs.py).

const { getText, getBuffer } = require('../http');
const { Cache } = require('../cache');
const { stripTags, htmlDecode, cleanTitle } = require('../text');

const BASE = 'https://gr.tvsubtitles.net/';
const indexCache = new Cache({ ttl: 48 * 3600 * 1000, max: 1 });

async function showIndex() {
  return indexCache.wrap('index', async () => {
    const page = await getText(`${BASE}tvshows.html`);
    const index = new Map();
    for (const [, id, name] of page.matchAll(/<a href="tvshow-(\d+)-\d+\.html"><b>([^<]+)<\/b><\/a>/gi)) {
      const key = cleanTitle(htmlDecode(name));
      if (!index.has(key)) index.set(key, id);
    }
    return index;
  });
}

function parseEpisodePage(page, lang = 'gr') {
  const out = [];
  for (const [, , href, body] of page.matchAll(/<a href="\/(subtitle-(\d+)\.html)">([\s\S]*?)<\/a>/gi)) {
    if (!body.includes(`flags/${lang}.gif`)) continue;
    const h5 = body.match(/<h5[^>]*>([\s\S]*?)<\/h5>/i);
    if (!h5) continue;
    const dl = body.match(/downloads\.png[^>]*>\s*(\d+)/i);
    out.push({ provider: 'tvsubs', id: href, name: stripTags(h5[1]), downloads: dl ? Number(dl[1]) : 0 });
  }
  return out;
}

async function search({ title, season, episode }) {
  if (season == null) return [];
  const showId = (await showIndex()).get(cleanTitle(title));
  if (!showId) return [];

  const seasonPage = await getText(`${BASE}tvshow-${showId}-${season}.html`);
  const key = `${season}x${String(episode).padStart(2, '0')}`;
  const re = new RegExp(`<td>${key}</td>\\s*<td[^>]*>\\s*<a href="(episode-\\d+\\.html)">`, 'i');
  const m = seasonPage.match(re);
  if (!m) return [];

  return parseEpisodePage(await getText(BASE + m[1]));
}

// Subtitle page -> download-N.html. That page either is the archive itself or
// a short wait page whose script assembles the file path from s1, s2... vars.
async function download(id) {
  if (!/^\d+$/.test(id)) throw new Error('bad id');
  const subUrl = `${BASE}subtitle-${id}.html`;
  const page = await getText(subUrl, { headers: { Referer: subUrl } });
  const wait = page.match(/href="(download-\d+\.html)"/i);
  if (!wait) throw new Error('TVsubtitles: no download link');
  const waitUrl = BASE + wait[1];
  const { buffer } = await getBuffer(waitUrl, { headers: { Referer: subUrl } });
  if (buffer.subarray(0, 2).toString('latin1') === 'PK' || buffer.subarray(0, 4).toString('latin1') === 'Rar!') return buffer;

  const text = buffer.toString('utf8');
  const parts = [...text.matchAll(/var s(\d+)\s*=\s*['"]([^'"]*)['"]/gi)]
    .sort((a, b) => Number(a[1]) - Number(b[1]))
    .map((p) => p[2]);
  if (!parts.length) throw new Error('TVsubtitles: download path not found');
  const fileUrl = BASE + encodeURI(parts.join('')).replace(/^\/+/, '');
  return (await getBuffer(fileUrl, { headers: { Referer: waitUrl } })).buffer;
}

module.exports = { search, download, parseEpisodePage, BASE };
