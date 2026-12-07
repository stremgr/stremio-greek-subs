'use strict';

// TvSubtitles.gr: the series companion of Subtitles.gr, same download backend
// (greeksubtitles.info). Finds the series on the letter index, opens the
// season page, then the Greek episode page, and lists its subtitles.
// Ported from the Kodi addon (resources/lib/providers/tvsubtitlesgr.py).

const { request, retry } = require('../http');
const { stripTags, htmlDecode } = require('../text');
const { download } = require('./subtitlesgr');

const BASE = 'https://www.tvsubtitles.gr';
const DEAD_ALIASES = ['//tvsubs.greek-subtitles.com', '//tv.greek-subtitles.com'];

// The origin sometimes redirects to dead aliases or answers 503, and some
// shards serve only one scheme, so retries alternate https and http and
// follow redirects by hand to repair the aliases.
async function open(url) {
  for (let hop = 0; hop < 4; hop++) {
    const origin = new URL(url).origin;
    const res = await request(url, { redirect: 'manual', headers: { Referer: `${origin}/` } });
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      let location = res.headers.get('location') || '';
      for (const alias of DEAD_ALIASES) location = location.replace(alias, '//www.tvsubtitles.gr');
      const next = new URL(location, url).href;
      if (next === url) throw new Error('TvSubtitles.gr degraded (alias redirect)');
      url = next;
      continue;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return Buffer.from(await res.arrayBuffer()).toString('utf8');
  }
  throw new Error(`TvSubtitles.gr redirect loop at ${url}`);
}

function fetchPage(url) {
  const alternate = url.startsWith('https://') ? url.replace('https://', 'http://') : url.replace('http://', 'https://');
  return retry((i) => open(i % 2 ? alternate : url), 4, 700);
}

function titleKey(name) {
  return stripTags(name).replace(/\([^)]*\)/g, ' ').toLowerCase().replace(/[^0-9a-z]+/g, ' ').trim();
}

// Similarity ratio 0..1 (same idea as Python's SequenceMatcher.ratio()).
function similarity(a, b) {
  if (a === b) return 1;
  const m = a.length, n = b.length;
  if (!m || !n) return 0;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return 1 - prev[n] / Math.max(m, n);
}

function findSeries(indexHtml, title) {
  const key = titleKey(title);
  let best = null, bestRatio = 0;
  const re = /<a[^>]+href=["']search_series\.php\?id=(\d+)&(?:amp;)?season=(\d+)["'][^>]*>([\s\S]{0,140}?)<\/a>/gi;
  for (const [, sid, , name] of indexHtml.matchAll(re)) {
    const candidate = titleKey(name.replace(/»/g, ' '));
    if (!candidate) continue;
    if (candidate === key) return sid;
    const ratio = similarity(key, candidate);
    if (ratio > bestRatio) { best = sid; bestRatio = ratio; }
  }
  return bestRatio >= 0.8 ? best : null;
}

function findEpisodeUrl(seasonHtml, season, episode) {
  const re = /<a[^>]+href=["']([^"']*episode_subs\.php\?[^"']*lang=Greek[^"']*)["']/gi;
  for (const [, raw] of seasonHtml.matchAll(re)) {
    const href = htmlDecode(raw);
    const q = new URL(href, `${BASE}/`).searchParams;
    if (Number(q.get('s')) === season && Number(q.get('e')) === episode) return new URL(href, `${BASE}/`).href;
  }
  return null;
}

function parseEpisode(html) {
  const rows = html.match(/<tr[^>]+on\w+=[\s\S]*?<\/tr>/gi) || [];
  const seen = new Set();
  const out = [];
  for (const row of rows) {
    const m = row.match(/download\.php\?id=(\d+)["'][^>]*>([\s\S]{0,160}?)<\/a>/i);
    if (!m || seen.has(m[1])) continue;
    seen.add(m[1]);
    const name = stripTags(m[2]);
    if (!name) continue;
    const plus = row.match(/class="plus">\s*(\d+)/i);
    out.push({ provider: 'tvsubtitlesgr', id: m[1], name, downloads: plus ? Number(plus[1]) : 0 });
  }
  return out;
}

async function search({ title, season, episode }) {
  if (season == null || episode == null) return [];
  const letterMatch = title.toLowerCase().match(/[0-9a-z]/);
  if (!letterMatch) return [];
  const letter = /\d/.test(letterMatch[0]) ? '0' : letterMatch[0];

  const index = await fetchPage(`${BASE}/show_index.php?in=${letter}`);
  const sid = findSeries(index, title);
  if (!sid) return [];

  const seasonPage = await fetchPage(`${BASE}/search_series.php?id=${sid}&season=${season}`);
  const episodeUrl = findEpisodeUrl(seasonPage, season, episode);
  if (!episodeUrl) return [];

  return parseEpisode(await fetchPage(episodeUrl));
}

module.exports = { search, download, findSeries, findEpisodeUrl, parseEpisode, similarity };
