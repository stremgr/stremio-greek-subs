'use strict';

// Offline tests for the extra sources, with each site's pages mocked in the
// shape the Kodi addon's regexes expect.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const zip = fs.readFileSync(path.join(__dirname, 'fixtures', 'movie.zip'));
const ok = (body, headers = {}) => new Response(body, { status: 200, headers });
const calls = [];

const GS_ROW = (token, dls, name) =>
  `<tr><td><img alt="el"></td><td><button onclick="downloadMe('${token}')">x</button></td><td><span class="d">${dls}</span></td><td>${name}</td></tr>`;

global.fetch = async (url, opts = {}) => {
  url = String(url);
  calls.push({ url, opts });
  // GreekSubs
  if (url === 'https://greeksubs.net/') return ok('home', { 'set-cookie': 'PHPSESSID=abc; path=/' });
  if (url === 'https://greeksubs.net/search/tt1375666') return ok('<a class="c" href="https://greeksubs.net/view/tt1375666/inception">x</a>');
  if (url === 'https://greeksubs.net/view/tt1375666/inception') {
    return ok(`<input type="hidden" id="secCode" value="SEC1"><table><tbody>${GS_ROW('tok1', '1.200', 'Inception.2010.1080p.WEB-DL-NTb')}
      <tr><td><img alt="en"></td><td><button onclick="downloadMe('tok2')">x</button></td><td><span>9</span></td><td>English</td></tr></tbody></table>`);
  }
  if (url === 'https://greeksubs.net/view/tt0903747') {
    return ok('<a href="https://greeksubs.net/view/tt0903747/season-2-episode-5-x">e</a><a href="https://greeksubs.net/view/tt0903747/season-2-episode-51">no</a>' +
      '<a href="https://greeksubs.net/view/greekmtdb:season:1:2/season-2-complete-pack">p</a>');
  }
  if (url.includes('greeksubs.net/view/tt0903747/season-2-episode-5-x')) return ok(`<input id="secCode" value="S"><tbody>${GS_ROW('e5', '3', 'Show.S02E05.720p')}</tbody>`);
  if (url.includes('season-2-complete-pack')) return ok(`<input id="secCode" value="S"><tbody>${GS_ROW('pk', '7', 'Show.S02.Complete')}</tbody>`);
  if (url === 'https://greeksubs.net/dll/tok1/0/SEC1') {
    if (opts.method === 'POST') return ok(zip);
    return ok('<input name="uid" value="tt1375666"><input name="output" value="Inception.srt">');
  }
  // TVsubtitles.net
  if (url === 'https://gr.tvsubtitles.net/tvshows.html') return ok('<a href="tvshow-55-1.html"><b>Breaking Bad</b></a>');
  if (url === 'https://gr.tvsubtitles.net/tvshow-55-2.html') return ok('<td>2x05</td>\n<td align="left"><a href="episode-999.html">');
  if (url === 'https://gr.tvsubtitles.net/episode-999.html') {
    return ok('<a href="/subtitle-31.html"><img src="images/flags/gr.gif"><h5>Breaking.Bad.S02E05.HDTV-XII</h5><img src="downloads.png"> 88</a>' +
      '<a href="/subtitle-32.html"><img src="images/flags/en.gif"><h5>English</h5></a>');
  }
  if (url === 'https://gr.tvsubtitles.net/subtitle-31.html') return ok('<a href="download-31.html">dl</a>');
  if (url === 'https://gr.tvsubtitles.net/download-31.html') return ok("<script>var s2 = '/31.zip'; var s1 = 'files/2010';</script>");
  if (url === 'https://gr.tvsubtitles.net/files/2010/31.zip') return ok(zip);
  // Moviesubtitles.org
  if (url.startsWith('http://www.moviesubtitles.org/search.php')) {
    return new Response('<a href="/movie-77.html">Inception (2010)</a><a href="/movie-78.html">Inception (1999)</a>', { status: 500 });
  }
  if (url === 'http://www.moviesubtitles.org/movie-77.html') {
    return ok('<a href="/subtitle-501.html" class="x"><img src="flags/gr.gif"><b>Inception.2010.BluRay-SPARKS</b><img src="downloads.png"></td><td> 40 </td></a>');
  }
  // YIFY
  if (url === 'https://yifysubtitles.org/movie-imdb/tt1375666') {
    return ok('<tr data-id="1"><td>Greek</td><td><a href="/subtitles/inception-greek-yify-1">subtitle Inception.2010.720p.BrRip-YIFY</a></td></tr>' +
      '<tr data-id="2"><td>English</td><td><a href="/subtitles/inception-english-yify-2">subtitle Eng</a></td></tr>');
  }
  if (url === 'https://yifysubtitles.org/subtitles/inception-greek-yify-1') {
    return ok('<a class="btn-icon download-subtitle" href="/subtitle/inception-greek-yify-1.zip">dl</a>');
  }
  if (url === 'https://yifysubtitles.ch/subtitle/inception-greek-yify-1.zip') return ok(zip);
  return new Response('not found', { status: 404 });
};

const movie = { imdb: 'tt1375666', title: 'Inception', year: 2010 };

test('GreekSubs: movie search and two-step form download', async () => {
  const gs = require('../lib/providers/greeksubs');
  const res = await gs.search(movie);
  assert.strictEqual(res.length, 1);
  assert.strictEqual(res[0].downloads, 1200);
  const data = await gs.download(res[0].id);
  assert.strictEqual(data.readUInt32LE(0), 0x04034b50);
  const post = calls.find((c) => c.opts.method === 'POST');
  assert.match(post.opts.body, /uid=tt1375666/);
  assert.match(post.opts.headers.Cookie || '', /PHPSESSID=abc/);
});

test('GreekSubs: series finds exact episode (not 51) plus season pack', async () => {
  const gs = require('../lib/providers/greeksubs');
  const res = await gs.search({ imdb: 'tt0903747', title: 'Show', season: 2, episode: 5 });
  assert.deepStrictEqual(res.map((r) => r.name).sort(), ['Show.S02.Complete', 'Show.S02E05.720p']);
});

test('TVsubtitles: episode lookup and wait-page download', async () => {
  const tv = require('../lib/providers/tvsubs');
  const res = await tv.search({ title: 'Breaking Bad', season: 2, episode: 5 });
  assert.deepStrictEqual(res.map((r) => [r.id, r.name, r.downloads]), [['31', 'Breaking.Bad.S02E05.HDTV-XII', 88]]);
  const data = await tv.download('31');
  assert.strictEqual(data.readUInt32LE(0), 0x04034b50);
});

test('Moviesubtitles: picks the right year, reads 500 responses', async () => {
  const ms = require('../lib/providers/moviesubs');
  const res = await ms.search(movie);
  assert.deepStrictEqual(res.map((r) => [r.id, r.name, r.downloads]), [['501', 'Inception.2010.BluRay-SPARKS', 40]]);
});

test('YIFY: Greek rows only, download resolved lazily', async () => {
  const y = require('../lib/providers/yifi');
  const res = await y.search(movie);
  assert.strictEqual(res.length, 1);
  assert.strictEqual(res[0].name, 'Inception.2010.720p.BrRip-YIFY');
  assert.strictEqual((await y.download(res[0].id)).readUInt32LE(0), 0x04034b50);
});
