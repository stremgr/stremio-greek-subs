'use strict';

// Offline tests: the sites are mocked, so these check parsing, matching,
// archive handling and the HTTP routes, not the live sites.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const fixture = (n) => fs.readFileSync(path.join(__dirname, 'fixtures', n));

const SEARCH_HTML = `<html><head><meta charset="iso-8859-7"></head><body><table>
<tr onmouseover="h(this)"><td><img src="/flags/el.gif"></td>
<td><a href="https://gr.greek-subtitles.com/inception-2010/111/" onclick="runme('x')">Inception (2010) 1080p WEB-DL x264-NTb</a></td>
<td class="latest_downloads">1.234</td></tr>
<tr onmouseover="h(this)"><td><img src="/flags/el.gif"></td>
<td><a href="https://gr.greek-subtitles.com/inception-2010/222/" onclick="runme('x')">Inception (2010) BluRay x264-SPARKS</a></td>
<td class="latest_downloads">5000</td></tr>
<tr onmouseover="h(this)"><td><img src="/flags/en.gif"></td>
<td><a href="https://gr.greek-subtitles.com/inception-2010/333/" onclick="runme('x')">Inception (2010) English</a></td>
<td class="latest_downloads">9</td></tr>
<tr onmouseover="h(this)"><td><img src="/flags/el.gif"></td>
<td><a href="https://gr.greek-subtitles.com/inception-2/444/" onclick="runme('x')">Inception Two (1999)</a></td>
<td class="latest_downloads">9</td></tr>
</table></body></html>`;

const TV_INDEX = `<a href="search_series.php?id=77&season=1">Show (2020-2024) »</a>
<a href="search_series.php?id=78&season=1">Showgirls</a>`;
const TV_SEASON = `<a href="episode_subs.php?id=77&amp;s=2&amp;e=5&amp;lang=Greek">E5</a>
<a href="episode_subs.php?id=77&amp;s=2&amp;e=4&amp;lang=Greek">E4</a>`;
const TV_EPISODE = `<table><tr onmouseover="x"><td><a href="download.php?id=9001">Show S02E05 720p HDTV-AAA</a></td>
<td class="plus">12</td></tr></table>`;

function mockFetch() {
  global.fetch = async (url) => {
    url = String(url);
    const ok = (body, type = 'text/html') => new Response(body, { status: 200, headers: { 'content-type': type } });
    if (url.includes('cinemeta') && url.includes('/movie/')) return ok(JSON.stringify({ meta: { name: 'Inception', year: '2010' } }));
    if (url.includes('cinemeta') && url.includes('/series/')) return ok(JSON.stringify({ meta: { name: 'Show', releaseInfo: '2020-2024' } }));
    if (url.includes('search.php?name=Inception')) return ok(Buffer.from(SEARCH_HTML, 'latin1'));
    if (url.includes('search.php')) return ok('<html></html>');
    if (url.includes('show_index.php')) return ok(TV_INDEX);
    if (url.includes('search_series.php')) return ok(TV_SEASON);
    if (url.includes('episode_subs.php')) return ok(TV_EPISODE);
    if (url.includes('getp.php?id=111') || url.includes('getp.php?id=222')) return ok(fixture('movie.zip'), 'application/zip');
    if (url.includes('getp.php?id=9001')) return ok(fixture('season.zip'), 'application/zip');
    return new Response('nope', { status: 404 });
  };
}

test('subtitles.gr parsing keeps Greek, relevant rows only', () => {
  const { parseResults } = require('../lib/providers/subtitlesgr');
  const rows = parseResults(SEARCH_HTML, { title: 'Inception', year: 2010 });
  assert.deepStrictEqual(rows.map((r) => r.id).sort(), ['111', '222']);
  assert.strictEqual(rows.find((r) => r.id === '111').downloads, 1234);
});

test('release matching prefers same group and source', () => {
  const { score } = require('../lib/match');
  const file = 'Inception.2010.1080p.WEB-DL.DDP5.1.x264-NTb.mkv';
  assert.ok(score('Inception (2010) 1080p WEB-DL x264-NTb', file) > score('Inception (2010) BluRay x264-SPARKS', file));
  assert.strictEqual(score('anything', ''), 0);
});

test('movie search ranks by filename and serves UTF-8 SRT', async () => {
  mockFetch();
  const { findSubtitles, getSubtitleFile } = require('../lib/addon');
  const subs = await findSubtitles('movie', 'tt1375666', { filename: 'Inception.2010.1080p.WEB-DL.x264-NTb.mkv' }, 'http://h');
  assert.strictEqual(subs.length, 2);
  assert.strictEqual(subs[0].id, 'subtitlesgr-111');
  assert.strictEqual(subs[0].lang, 'ell');

  const u = new URL(subs[0].url);
  const text = await getSubtitleFile('subtitlesgr', '111', { filename: u.searchParams.get('f') });
  assert.match(text, /Καλησπέρα, κόσμε!/); // decoded from windows-1253, picked the WEB-DL file
  assert.ok(!text.includes('\r'));
});

test('series: tvsubtitles walk + episode picked from nested zip (UTF-16)', async () => {
  mockFetch();
  const { findSubtitles, getSubtitleFile } = require('../lib/addon');
  const subs = await findSubtitles('series', 'tt0000001:2:5', {}, 'http://h');
  assert.ok(subs.some((s) => s.id === 'tvsubtitlesgr-9001'));
  const text = await getSubtitleFile('tvsubtitlesgr', '9001', { season: 2, episode: 5 });
  assert.match(text, /E05, κόσμε!/);
});

test('HTTP routes', async () => {
  mockFetch();
  const realFetch = globalThis.fetch;
  const { server } = require('../index');
  await new Promise((r) => server.listen(0, r));
  const port = server.address().port;
  const http = require('http');
  const get = (p) => new Promise((resolve, reject) => {
    http.get({ port, path: p }, (res) => {
      let b = '';
      res.on('data', (c) => (b += c));
      res.on('end', () => resolve({ status: res.statusCode, body: b, headers: res.headers }));
    }).on('error', reject);
  });
  try {
    const man = await get('/manifest.json');
    assert.strictEqual(man.status, 200);
    assert.deepStrictEqual(JSON.parse(man.body).resources, ['subtitles']);
    assert.strictEqual(man.headers['access-control-allow-origin'], '*');

    const extra = encodeURIComponent('filename=Inception.2010.BluRay.x264-SPARKS.mkv&videoSize=1');
    const list = await get(`/subtitles/movie/tt1375666/${extra}.json`);
    const subs = JSON.parse(list.body).subtitles;
    assert.strictEqual(subs[0].id, 'subtitlesgr-222');

    const file = await get(new URL(subs[0].url).pathname + new URL(subs[0].url).search);
    assert.strictEqual(file.status, 200);
    assert.match(file.body, /BLURAY, κόσμε!/);
  } finally {
    server.close();
    globalThis.fetch = realFetch;
  }
});
