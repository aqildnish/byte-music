# ByteMusic

A lightweight music-player PWA built with vanilla JavaScript and Cloudflare Workers.

## Playback sources

- Free Full Tracks searches Internet Archive for complete audio files with explicit Creative Commons or public-domain license metadata. Tracks are shown separately with file format and license/archive links.
- PencariMusic is a separate add-on source, proxied through the Cloudflare Worker and played as direct audio streams when available. Streams shorter than 45 seconds or without a measurable duration are rejected; actual content and audio quality depend on the provider.
- YouTube Audio and video results always play through YouTube's embedded player. Open-licensed tracks never switch to YouTube automatically.
- Short commercial previews are not used. ByteMusic does not extract or proxy audio from YouTube.
- Search results are relevance-ranked across catalogs, with up to 30 results from supported sources. Lyrics are looked up through LRCLIB first and Lyrics.ovh as a plain-text fallback.
- Audio quality preference selects standard or lossless files when Internet Archive provides both; other providers choose their own playback quality.

No free legal source provides every commercial song in full; the open-license collection is limited to material whose rights holders permit free distribution. The mini-player, media controls, minimize button, and PiP are available where supported.

## Main files

- `index.html` — app layout and settings
- `style.css` — responsive visual styling
- `api.js` — PencariMusic and YouTube search, licensed recording lookup, and lyrics
- `player.js` — playback engine, queue, and media-session controls
- `ui.js` — search, library, and navigation
- `worker.js` — PencariMusic and YouTube search endpoints
- `sw.js` — PWA asset cache

Deploy with the included `wrangler.jsonc` configuration.
