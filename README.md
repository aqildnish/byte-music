# byte-music
self-music-player


bytemusic/
├── index.html      # Clean HTML layout & modals
├── style.css       # Apple Music animations, sliders & glassmorphism
├── api.js          # Search, 320kbps AAC + YT fallback, 1000×1000 HD covers & lyrics
├── app.js          # Audio/YT playback engine, lock-screen controls & gestures
├── manifest.json   # (Keep as-is)
└── sw.js           # Updated to cache the split CSS & JS files

Search includes official audio, YouTube audio/video, and free Internet Archive
recordings only when a Creative Commons/public-domain license and a lossless
file are both present. YouTube video playback uses the official embedded player;
captions, quality selection, PiP, and comments depend on YouTube/browser support,
and comments/video metadata require a YouTube Data API v3 key in Settings.
