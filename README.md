# ByteMusic

A lightweight music-player PWA built with vanilla JavaScript and Cloudflare Workers.

## Playback sources

- Official Music results play Apple Music or Deezer previews when available, or matching Internet Archive recordings with Creative Commons/public-domain licenses. Full commercial tracks open at their official provider.
- YouTube Audio and video results always play through YouTube's embedded player. Catalog tracks never switch to YouTube automatically.
- ByteMusic does not extract or proxy audio from YouTube.

Commercial catalog previews are short samples, not full tracks. Full-length commercial playback requires the relevant provider; fixed bitrate depends on that provider and the browser/device. The mini-player, media controls, minimize button, and PiP are available where supported.

## Main files

- `index.html` — app layout and settings
- `style.css` — responsive visual styling
- `api.js` — music catalog, YouTube search, licensed recording lookup, and lyrics
- `player.js` — playback engine, queue, and media-session controls
- `ui.js` — search, library, and navigation
- `worker.js` — catalog and YouTube search endpoints
- `sw.js` — PWA asset cache

Deploy with the included `wrangler.jsonc` configuration.
