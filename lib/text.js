'use strict';

// Text helpers: page/subtitle decoding, tokenising and title relevance.
// The relevance rules are ported from the Kodi addon's Subtitlesgr._relevant.

const STOPWORDS = new Set(['the', 'a', 'an', 'of', 'and']);

function tryDecode(buffer, encoding) {
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(buffer);
  } catch {
    return null;
  }
}

// HTML pages: honour the declared charset (these sites are often iso-8859-7),
// then fall back to utf-8 and the Greek code pages.
function decodeHtml(buffer) {
  const head = buffer.subarray(0, 2048).toString('latin1');
  const m = head.match(/charset=["']?([\w-]+)/i);
  const candidates = [];
  if (m) candidates.push(m[1].toLowerCase());
  candidates.push('utf-8', 'iso-8859-7', 'windows-1253');
  for (const enc of candidates) {
    const text = tryDecode(buffer, enc);
    if (text !== null) return text;
  }
  return buffer.toString('utf8');
}

// Subtitle files: detect BOMs, then utf-8, then the Greek Windows code page
// (the usual encoding of Greek .srt files). Output is always a JS string.
function decodeSubtitle(buffer) {
  if (buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return buffer.subarray(3).toString('utf8');
  }
  if (buffer[0] === 0xff && buffer[1] === 0xfe) return new TextDecoder('utf-16le').decode(buffer.subarray(2));
  if (buffer[0] === 0xfe && buffer[1] === 0xff) return new TextDecoder('utf-16be').decode(buffer.subarray(2));
  // UTF-16 without BOM: every other byte of ASCII text is zero.
  const sample = buffer.subarray(0, 200);
  let zeroOdd = 0;
  for (let i = 1; i < sample.length; i += 2) if (sample[i] === 0) zeroOdd++;
  if (sample.length > 20 && zeroOdd > sample.length / 4) return new TextDecoder('utf-16le').decode(buffer);
  const utf8 = tryDecode(buffer, 'utf-8');
  if (utf8 !== null) return utf8;
  return new TextDecoder('windows-1253').decode(buffer);
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function htmlDecode(s) {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
}

function stripTags(s) {
  return htmlDecode(s.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

// Lowercase tokens, accents folded, digits kept.
function words(text) {
  return String(text)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

// True when a result row names the searched title (every word of it), carries
// the queried year or no year, and for episodes names that episode.
function relevant(result, { title, year, season, episode }) {
  const wanted = words(title).filter((w) => !STOPWORDS.has(w));
  const have = words(result);
  const found = new Set(have);
  if (wanted.length && !wanted.every((w) => found.has(w))) return false;

  if (year) {
    const years = have.filter((w) => /^(19|20)\d{2}$/.test(w));
    if (years.length && !years.includes(String(year)) && season == null) return false;
  }

  if (season != null && episode != null) {
    const flat = have.join('');
    const s = String(season), e = String(episode).padStart(2, '0');
    const markers = [`s${s.padStart(2, '0')}e${e}`, `${s}x${e}`, `${s.padStart(2, '0')}x${e}`,
      `season${s.padStart(2, '0')}episode${e}`];
    if (!markers.some((m) => flat.includes(m))) return false;
  }
  return true;
}

// Title key for cross-site matching: "The Matrix" == "Matrix" == "matrix!".
function cleanTitle(title) {
  return String(title)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .replace(/^(the|a)\s+/i, '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]/g, '');
}

module.exports = { decodeHtml, decodeSubtitle, htmlDecode, stripTags, words, relevant, cleanTitle };
