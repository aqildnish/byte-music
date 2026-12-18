# byte-music
self-music-player


bytemusic/
├── index.html      # Clean HTML layout & modals
├── style.css       # Apple Music animations, sliders & glassmorphism
├── api.js          # Search, 320kbps AAC + YT fallback, 1000×1000 HD covers & lyrics
├── app.js          # Audio/YT playback engine, lock-screen controls & gestures
├── manifest.json   # (Keep as-is)
└── sw.js           # Updated to cache the split CSS & JS files

Playback prefers a title-and-artist-matched Internet Archive lossless file when
it has a Creative Commons/public-domain license, and falls back to official AAC
audio when no compatible lossless file is available. YouTube search includes
audio and video; video playback uses the official embedded player;
captions, quality selection, PiP, and comments depend on YouTube/browser support,
and comments/video metadata require a YouTube Data API v3 key in Settings.
