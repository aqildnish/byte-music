# ByteMusic

A lightweight music-player PWA built with vanilla JavaScript and Cloudflare Workers.

## Playback sources

- The music catalog provides metadata and artwork. When a matching Internet Archive recording has a Creative Commons or public-domain license, ByteMusic can play its lossless file directly.
- Other catalog tracks fall back to YouTube's embedded player. YouTube selects playback quality adaptively; lock-screen and background playback depend on YouTube and the browser/device.
- ByteMusic does not extract or proxy audio from YouTube.

Full-length commercial catalog playback and a fixed bitrate cannot be guaranteed by a free web app. For the best source quality, use licensed lossless recordings or YouTube's supported player and quality controls.

## Main files

- `index.html` — app layout and settings
- `style.css` — responsive visual styling
- `api.js` — music catalog, YouTube search, licensed recording lookup, and lyrics
- `player.js` — playback engine, queue, and media-session controls
- `ui.js` — search, library, and navigation
- `worker.js` — catalog and YouTube search endpoints
- `sw.js` — PWA asset cache

Deploy with the included `wrangler.jsonc` configuration.
