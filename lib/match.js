'use strict';

// Scores how well a subtitle release name fits the video file being played.
// The release group is the strongest signal (same group = same cut and
// timing), then source (WEB-DL / BluRay ...), then resolution and codec.

const SOURCES = [
  ['webdl', /\bweb[ .-]?dl\b|\bweb\b(?![ .-]?rip)/i],
  ['webrip', /\bweb[ .-]?rip\b/i],
  ['bluray', /\bblu[ .-]?ray\b|\bbd[ .-]?rip\b|\bbr[ .-]?rip\b|\bbdremux\b/i],
  ['hdtv', /\bhdtv\b|\bpdtv\b/i],
  ['dvd', /\bdvd[ .-]?(rip|scr|r)?\b/i],
  ['cam', /\bcam\b|\bhdcam\b|\bts\b|\btelesync\b/i],
];

const RESOLUTIONS = [['2160p', /\b(2160p|4k|uhd)\b/i], ['1080p', /\b1080[pi]\b/i], ['720p', /\b720p\b/i], ['480p', /\b(480p|576p|sd)\b/i]];
const CODECS = [['x265', /\b(x265|h\.?265|hevc)\b/i], ['x264', /\b(x264|h\.?264|avc)\b/i], ['xvid', /\bxvid\b/i]];
const EDITIONS = /\b(extended|directors?[ .-]?cut|unrated|uncut|remastered|imax|theatrical)\b/i;

// Words that look like a trailing group but are not one.
const NOT_GROUPS = new Set(['mkv', 'mp4', 'avi', 'srt', 'sub', 'x264', 'x265', 'h264', 'h265', 'hevc',
  'aac', 'ac3', 'dts', 'web', 'webrip', 'bluray', 'hdtv', 'proper', 'repack', 'internal', 'greek', 'gr']);

function first(table, text) {
  for (const [name, re] of table) if (re.test(text)) return name;
  return null;
}

function group(text) {
  const clean = text.replace(/\.(mkv|mp4|avi|srt|sub|zip|rar)$/i, '').replace(/\[[^\]]*\]$/, '').trim();
  const m = clean.match(/-([A-Za-z0-9]{2,15})(?:\.[A-Za-z0-9]{2,5})?$/);
  if (m && !NOT_GROUPS.has(m[1].toLowerCase())) return m[1].toLowerCase();
  // Some subtitle uploads put the group last after a space or dot.
  const last = clean.split(/[ .\-_]/).pop();
  return last && /^[A-Za-z0-9]{3,12}$/.test(last) && !NOT_GROUPS.has(last.toLowerCase()) && !/^\d+p?$/i.test(last)
    ? last.toLowerCase()
    : null;
}

function parseRelease(text) {
  text = String(text || '');
  const ed = text.match(EDITIONS);
  return {
    source: first(SOURCES, text),
    resolution: first(RESOLUTIONS, text),
    codec: first(CODECS, text),
    edition: ed ? ed[1].toLowerCase().replace(/[ .-]/g, '') : null,
    group: group(text),
    tokens: new Set(text.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 1)),
  };
}

// Returns a number; higher is better. 0 means "no information either way".
function score(subtitleName, videoFilename) {
  if (!videoFilename) return 0;
  const sub = parseRelease(subtitleName);
  const vid = parseRelease(videoFilename);
  let s = 0;

  if (vid.group && sub.group && vid.group === sub.group) s += 50;
  else if (vid.group && sub.tokens.has(vid.group)) s += 40;

  if (vid.source && sub.source) {
    if (vid.source === sub.source) s += 20;
    // WEB-DL and WEBRip are usually the same timing.
    else if (['webdl', 'webrip'].includes(vid.source) && ['webdl', 'webrip'].includes(sub.source)) s += 10;
    else s -= 10;
  }
  if (vid.resolution && sub.resolution === vid.resolution) s += 5;
  if (vid.codec && sub.codec === vid.codec) s += 3;
  if (vid.edition && sub.edition === vid.edition) s += 10;
  else if (vid.edition !== sub.edition && (vid.edition || sub.edition)) s -= 5;

  // Small bonus for general token overlap (catches odd naming).
  let overlap = 0;
  for (const t of vid.tokens) if (sub.tokens.has(t)) overlap++;
  s += Math.min(overlap, 10) * 0.5;
  return s;
}

module.exports = { score, parseRelease };
