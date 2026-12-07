# Greek Subtitles (Subtitles.gr) – Stremio addon

Greek subtitles in Stremio from the same sources as the Kodi addon [service.subtitles.subtitles.gr](https://github.com/Twilight0/service.subtitles.subtitles.gr) by Twilight0. Its scraping logic is ported here, so this addon is GPL-3.0 as well. Not affiliated with or endorsed by any of the sites.

| Source | Movies | Series | Notes |
|---|---|---|---|
| Subtitles.gr | ✅ | ✅ | Episodes when uploaded with SxxEyy |
| TvSubtitles.gr | — | ✅ | Series companion of Subtitles.gr |
| GreekSubs.net | ✅ | ✅ | Includes whole-season packs |
| TVsubtitles.net | — | ✅ | |
| Moviesubtitles.org | ✅ | — | |
| YIFY Subtitles | ✅ | — | |

**Not included:** SubDL (its page scraping needs the same bot-protection workarounds; its API needs a personal key). Subs4Free / Subs4Series. They sit behind bot protection (Anubis, plus a captcha on downloads) that the Kodi addon gets around. Addic7ed and machine translation are also left out, because the Kodi addon uses them only for its English-to-Greek translation fallback.

## How it works

1. Stremio calls `/subtitles/{movie|series}/{imdbId[:season:episode]}/filename=….json`.
2. The addon gets the title and year from Cinemeta, then queries every enabled source in parallel. A source that is down or slow is skipped, and the others still answer.
3. Results from all sources are merged and ranked against the playing file's name: same release group > same source (WEB-DL/BluRay/HDTV) > resolution/codec. Ties go to the most downloaded.
4. Each result is labelled with its source, e.g. `[GreekSubs] …`, and points at `/sub/{provider}/{id}.srt`. When Stremio opens it, the addon downloads the archive, extracts the `.srt` (including RARs and season packs nested inside the ZIP), picks the right episode and best-matching file, converts it from Windows-1253/UTF-16 to UTF-8, and serves it.

Results and files are cached in memory (searches 6 h, files 24 h).

## Run locally (Stremio desktop on the same PC)

```bash
npm install
npm start
```

Then in Stremio: **Addons → search box → paste** `http://127.0.0.1:7000/manifest.json` → Install.

## Host it (needed for phone / TV)

Any host with Node 18+ and HTTPS works. Stremio requires HTTPS for remote addons.

**Your own server** (behind OpenLiteSpeed / Nginx as a reverse proxy):

```bash
npm install --omit=dev
PORT=7000 PUBLIC_URL=https://subs.example.gr node index.js
# keep it running, e.g.:  pm2 start index.js --name subtitlesgr
```

Proxy `https://subs.example.gr/` → `http://127.0.0.1:7000/`.

**Docker / Koyeb / Render:** use the included `Dockerfile`. Set `PUBLIC_URL` to the public URL if the host doesn't pass `X-Forwarded-Proto`/`Host`.

Install from: `https://subs.example.gr/manifest.json`, or open `https://subs.example.gr/`, which has an **Install in Stremio** button.

## Settings (environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `7000` | Listen port |
| `PUBLIC_URL` | auto | Public base URL used in subtitle links |
| `LANG_CODE` | `ell` | Language code sent to Stremio (try `gre` if Greek shows oddly) |
| `MAX_RESULTS` | `25` | Max subtitles returned per video |
| `HTTP_TIMEOUT_MS` | `15000` | Timeout for requests to the sites |
| `SOURCES` | all | Comma list to limit sources, e.g. `subtitlesgr,tvsubtitlesgr,greeksubs` |

## Tests

`npm test` runs offline tests with the sites mocked (parsing, ranking, ZIP/nested archives, encodings, HTTP routes).

## Notes

- Matching depends on Stremio sending the filename. Some streams (certain debrid/HTTP sources) don't, and then results are ordered by downloads only.
- Only `.srt` files are served. `.sub` (MicroDVD) files inside archives are skipped.
- If the sites change their HTML, update the regexes in `lib/providers/`.
