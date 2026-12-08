'use strict';

const pkg = require('../package.json');
const { getJson } = require('./http');
const { Cache } = require('./cache');
const { score } = require('./match');
const { extractSubtitles } = require('./archive');
const { decodeSubtitle, words } = require('./text');

// Every source, with the content types it covers and its display name.
const SOURCES = {
  subtitlesgr: { label: 'Subtitles.gr', types: ['movie', 'series'], mod: require('./providers/subtitlesgr') },
  tvsubtitlesgr: { label: 'TvSubtitles.gr', types: ['series'], mod: require('./providers/tvsubtitlesgr') },
  greeksubs: { label: 'GreekSubs', types: ['movie', 'series'], mod: require('./providers/greeksubs') },
  tvsubs: { label: 'TVsubtitles', types: ['series'], mod: require('./providers/tvsubs') },
  moviesubs: { label: 'Moviesubtitles', types: ['movie'], mod: require('./providers/moviesubs') },
  yifi: { label: 'YIFY', types: ['movie'], mod: require('./providers/yifi') },
};

// SOURCES=subtitlesgr,greeksubs,... limits which sources are used (default: all).
const ENABLED = (process.env.SOURCES || Object.keys(SOURCES).join(','))
  .split(',').map((s) => s.trim()).filter((s) => SOURCES[s]);

const providers = Object.fromEntries(Object.entries(SOURCES).map(([k, v]) => [k, v.mod]));

// Stremio expects an ISO 639-2 code. 'ell' is Greek; override with LANG_CODE
// if your Stremio version labels it oddly (e.g. set LANG_CODE=gre).
const LANG = process.env.LANG_CODE || 'ell';
const MAX_RESULTS = Number(process.env.MAX_RESULTS || 25);

const HOUR = 3600 * 1000;
const metaCache = new Cache({ ttl: 7 * 24 * HOUR, max: 2000 });
const searchCache = new Cache({ ttl: 6 * HOUR, max: 2000 });
const archiveCache = new Cache({ ttl: 24 * HOUR, max: 200 });
const fileCache = new Cache({ ttl: 24 * HOUR, max: 500 });

const manifest = {
  id: 'community.subtitles.gr',
  version: pkg.version,
  name: 'Greek Subtitles (Subtitles.gr)',
  description: 'Ελληνικοί υπότιτλοι από Subtitles.gr, TvSubtitles.gr, GreekSubs, TVsubtitles, Moviesubtitles και YIFY. ' +
    'Not affiliated with or endorsed by the sites.',
  resources: ['subtitles'],
  types: ['movie', 'series'],
  idPrefixes: ['tt'],
  catalogs: [],
  behaviorHints: { configurable: false, configurationRequired: false },
};

// "tt0903747" or "tt0903747:2:5"
function parseId(type, id) {
  const [imdb, s, e] = id.split(':');
  if (!/^tt\d+$/.test(imdb)) return null;
  if (type === 'series') {
    if (!s || !e) return null;
    return { imdb, season: Number(s), episode: Number(e) };
  }
  return { imdb };
}

// The extra segment is a query string: filename=...&videoHash=...&videoSize=...
function parseExtra(extra) {
  if (!extra) return {};
  return Object.fromEntries(new URLSearchParams(extra));
}

async function getMeta(type, imdb) {
  return metaCache.wrap(`${type}:${imdb}`, async () => {
    const { meta } = await getJson(`https://v3-cinemeta.strem.io/meta/${type}/${imdb}.json`);
    if (!meta || !meta.name) throw new Error(`No Cinemeta entry for ${imdb}`);
    const year = meta.year || (String(meta.releaseInfo || '').match(/\d{4}/) || [])[0];
    return { title: meta.name, year: year ? Number(String(year).slice(0, 4)) : null };
  });
}

// Full name (title kept) by default; SHORT_LABELS=1 drops the movie title/year.
const SHORT_LABELS = process.env.SHORT_LABELS === '1';

// Only removes filler words: "Matrix, The 1999 greek subtitles (1080p.ESiR)"
// -> "Matrix, The 1999 (1080p.ESiR)"
function cleanLabel(name) {
  const s = String(name)
    .replace(/\b(greek|ελληνικοί|ελληνικοι)\s+(subtitles?|υπότιτλοι|υποτιτλοι)\b/gi, ' ')
    .replace(/\bsubtitles?\b/gi, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return s.length >= 3 ? s : String(name).trim();
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// "Inception (2010) 1080p WEB-DL x264-NTb"                 -> "1080p WEB-DL x264-NTb"
// "Matrix, The 1999 greek subtitles (1080p.ESiR)"          -> "1080p.ESiR"
// "The.Matrix.1999.1080p.BluRay.x264-AMIABLE"              -> "1080p.BluRay.x264-AMIABLE"
function shortLabel(name, title) {
  let s = String(name)
    .replace(/\b(greek|ελληνικοί|ελληνικοι)\s+(subtitles?|υπότιτλοι|υποτιτλοι)\b/gi, ' ')
    .replace(/\bsubtitles?\b/gi, ' ');
  const words = String(title).replace(/^(the|a|an)\s+/i, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (words.length) {
    const sep = "[\\s._:,'’&-]+";
    const re = new RegExp(`^\\s*(?:(?:the|a|an)${sep})?${words.map(escapeRe).join(sep)}` +
      `(?:${sep}(?:the|a|an)\\b)?[\\s._,-]*(?:[([]?\\s*(?:19|20)\\d{2}\\s*[)\\]]?)?[\\s._,-]*`, 'iu');
    s = s.replace(re, '');
  }
  s = s.replace(/\s{2,}/g, ' ').trim();
  const wrapped = s.match(/^\((.*)\)$/);
  if (wrapped) s = wrapped[1].trim();
  return s.length >= 3 ? s : String(name).trim();
}

async function findSubtitles(type, id, extra, baseUrl) {
  const parsed = parseId(type, id);
  if (!parsed) return [];
  const { title, year } = await getMeta(type, parsed.imdb);
  const info = { imdb: parsed.imdb, title, year, season: parsed.season, episode: parsed.episode };

  const active = ENABLED.filter((name) => SOURCES[name].types.includes(type));
  const settled = await Promise.allSettled(
    active.map((name) =>
      searchCache.wrap(`${name}:${type}:${id}`, () => providers[name].search(info)),
    ),
  );

  const results = [];
  const seen = new Set();
  settled.forEach((r, i) => {
    if (r.status === 'rejected') {
      console.warn(`[${active[i]}] search failed for ${id}: ${r.reason && r.reason.message}`);
      return;
    }
    for (const item of r.value) {
      const key = `${item.provider}:${item.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      results.push({ ...item, score: score(item.name, extra.filename) });
    }
  });

  results.sort((a, b) => b.score - a.score || b.downloads - a.downloads);

  return results.slice(0, MAX_RESULTS).map((item) => {
    const q = new URLSearchParams();
    if (extra.filename) q.set('f', extra.filename);
    if (parsed.season != null) { q.set('s', parsed.season); q.set('e', parsed.episode); }
    const qs = q.toString();
    return {
      id: `${item.provider}-${item.id}`,
      url: `${baseUrl}/sub/${item.provider}/${item.id}.srt${qs ? `?${qs}` : ''}`,
      lang: LANG,
      // Not shown by every Stremio client, but handy where it is.
      // Release first (what you choose by), source last, so a truncated
      // label in Stremio's menu still shows the useful part.
      label: `${SHORT_LABELS ? shortLabel(item.name, title) : cleanLabel(item.name)} · ${SOURCES[item.provider].label}`,
    };
  });
}

// Picks the best .srt from an archive: right episode first (season packs),
// then closest to the video filename.
function pickFile(files, { filename, season, episode }) {
  let candidates = files;
  if (season != null && episode != null && files.length > 1) {
    const e = String(episode).padStart(2, '0');
    const markers = [`s${String(season).padStart(2, '0')}e${e}`, `${season}x${e}`];
    const matching = files.filter((f) => {
      const flat = words(f.name).join('');
      return markers.some((m) => flat.includes(m));
    });
    if (matching.length) candidates = matching;
  }
  return candidates
    .map((f) => ({ f, s: score(f.name.split('/').pop(), filename) }))
    .sort((a, b) => b.s - a.s)[0].f;
}

async function getSubtitleFile(provider, id, opts) {
  const p = providers[provider];
  if (!p || !/^[A-Za-z0-9_-]{1,2000}$/.test(id)) throw Object.assign(new Error('Not found'), { status: 404 });
  const key = `${provider}:${id}:${opts.filename || ''}:${opts.season ?? ''}:${opts.episode ?? ''}`;
  return fileCache.wrap(key, async () => {
    const archive = await archiveCache.wrap(`${provider}:${id}`, () => p.download(id));
    const files = await extractSubtitles(archive, `${id}.srt`);
    if (!files.length) throw new Error(`No .srt inside archive ${provider}:${id}`);
    const chosen = pickFile(files, opts);
    const text = decodeSubtitle(chosen.data).replace(/^﻿/, '').replace(/\r\n?/g, '\n');
    if (!text.includes('-->')) throw new Error(`${chosen.name} does not look like an SRT file`);
    return text;
  });
}

module.exports = { shortLabel, cleanLabel, manifest, findSubtitles, getSubtitleFile, parseId, parseExtra, pickFile };
