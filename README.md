# ByteMusic

A lightweight music-player PWA built with vanilla JavaScript and Cloudflare Workers.

## Playback sources

- Free Full Tracks searches Internet Archive for complete audio files with explicit Creative Commons or public-domain license metadata. Tracks are shown separately with file format and license/archive links.
- YouTube Audio and video results always play through YouTube's embedded player. Open-licensed tracks never switch to YouTube automatically.
- Short commercial previews are not used. ByteMusic does not extract or proxy audio from YouTube.

No free legal source provides every commercial song in full; the open-license collection is limited to material whose rights holders permit free distribution. The mini-player, media controls, minimize button, and PiP are available where supported.

## Main files

- `index.html` — app layout and settings
- `style.css` — responsive visual styling
- `api.js` — YouTube search, licensed recording lookup, and lyrics
- `player.js` — playback engine, queue, and media-session controls
- `ui.js` — search, library, and navigation
- `worker.js` — YouTube search endpoint
- `sw.js` — PWA asset cache

Deploy with the included `wrangler.jsonc` configuration.
