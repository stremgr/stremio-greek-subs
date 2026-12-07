'use strict';

// Subtitles.gr (gr.greek-subtitles.com): movies, and episodes when the
// uploader named them with SxxEyy. Ported from the Kodi addon
// service.subtitles.subtitles.gr (resources/lib/providers/subtitlesgr.py).

const { request, getBuffer, retry } = require('../http');
const { decodeHtml, stripTags, htmlDecode, relevant } = require('../text');

const BASE = 'https://gr.greek-subtitles.com';
const DOWNLOAD = 'https://www.greeksubtitles.info';

function parseResults(html, info, language = 'el') {
  const flag = `flags/${language}.gif`;
  const rows = html.match(/<tr\b(?=[^>]*\son\w+\s*=)[^>]*>[\s\S]*?<\/tr>/gi) || [];
  const byName = new Map();

  for (const row of rows) {
    if (!row.includes(flag)) continue;

    const a = row.match(/<a\b([^>]*\bonclick\s*=\s*["']?runme[^>]*)>([\s\S]*?)<\/a>/i);
    if (!a) continue;

    const name = stripTags(a[2]);
    if (!name || !relevant(name, info)) continue;

    const hrefMatch = a[1].match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const href = htmlDecode((hrefMatch && (hrefMatch[1] || hrefMatch[2] || hrefMatch[3])) || '');
    const ids = [...(href + '/').matchAll(/\/(\d+)\//g)];
    if (!ids.length) continue;
    const id = ids[ids.length - 1][1];

    const dl = row.match(/<td[^>]*class=["']?latest_downloads["']?[^>]*>([\s\S]*?)<\/td>/i);
    const downloads = dl ? Number(stripTags(dl[1]).replace(/\D/g, '')) || 0 : 0;

    // The same release is uploaded repeatedly: keep the most downloaded copy.
    const key = name.toLowerCase();
    const prev = byName.get(key);
    if (!prev || downloads > prev.downloads) {
      byName.set(key, { provider: 'subtitlesgr', id, name, downloads });
    }
  }
  return [...byName.values()];
}

function buildQuery({ title, year, season, episode }) {
  if (season != null && episode != null) {
    return `${title} S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`;
  }
  return year ? `${title} (${year})` : title;
}

async function search(info) {
  const query = buildQuery(info).replace(/\s+/g, ' ').trim();
  const url = `${BASE}/search.php?name=${encodeURIComponent(query).replace(/%20/g, '+')}`;
  const { buffer } = await retry(() => getBuffer(url, { headers: { Referer: `${BASE}/` } }), 2);
  return parseResults(decodeHtml(buffer), info);
}

// getp.php redirects to the actual archive; fetch follows the redirect.
async function download(id) {
  if (!/^\d+$/.test(id)) throw new Error('bad id');
  const url = `${DOWNLOAD}/getp.php?id=${id}`;
  return retry(async () => {
    const res = await request(url, { headers: { Referer: `${DOWNLOAD}/` } });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return Buffer.from(await res.arrayBuffer());
  }, 2);
}

module.exports = { search, download, parseResults, buildQuery, DOWNLOAD };
