window.ByteAPI = (() => {
  const FALLBACK_COVER =
    'data:image/svg+xml;utf8,' +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600">
        <defs>
          <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#fa243c"/>
            <stop offset="100%" stop-color="#18181b"/>
          </linearGradient>
        </defs>
        <rect width="600" height="600" fill="url(#g)"/>
        <circle cx="300" cy="300" r="110" fill="rgba(0,0,0,0.35)"/>
        <path d="M275 245v110l90-55z" fill="#ffffff"/>
      </svg>`
    );

  const SAAVN_ENDPOINTS = [
    'https://saavn.sumit.co/api/search/songs',
    'https://jiosaavn-api-privatecvc2.vercel.app/search/songs',
    'https://saavn-api-sigma.vercel.app/api/search/songs'
  ];

  const AUDIUS_HOSTS = [
    'https://discoveryprovider.audius.co',
    'https://discoveryprovider2.audius.co'
  ];

  const PIPED_INSTANCES = [
    'https://pipedapi.kavin.rocks',
    'https://pipedapi.tokhmi.xyz',
    'https://pipedapi.moomoo.me'
  ];

  function toHttps(url) {
    if (!url || typeof url !== 'string') return '';
    return url.replace(/^http:\/\//i, 'https://');
  }

  function decodeHtml(str) {
    if (!str) return '';
    const txt = document.createElement('textarea');
    txt.innerHTML = str;
    return txt.value;
  }

  function upgradeItunesArt(url) {
    if (!url) return FALLBACK_COVER;
    return toHttps(url).replace(/\/\d+x\d+bb\./, '/1200x1200bb.');
  }

  async function fetchWithTimeout(url, ms = 9000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    try {
      return await fetch(url, { signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  // ==========================================
  // 1. HD ARTWORK UPGRADER (1200x1200 iTunes)
  // ==========================================
  async function fetchHdArtwork(title, artist, fallbackUrl) {
    try {
      const q = encodeURIComponent(`${title} ${artist}`.trim());
      const res = await fetchWithTimeout(`https://itunes.apple.com/search?term=${q}&entity=song&limit=3`, 6000);
      if (!res.ok) return fallbackUrl;
      const data = await res.json();
      const hit = data.results?.[0];
      if (hit?.artworkUrl100) {
        return upgradeItunesArt(hit.artworkUrl100);
      }
    } catch (_) {}
    return fallbackUrl;
  }

  // ==========================================
  // 2. LIVE TRENDING TOP PICKS (Malaysia + Global)
  // ==========================================
  async function fetchTrendingTopPicks() {
    const feeds = [
      { url: 'https://itunes.apple.com/my/rss/topsongs/limit=8/json', tag: 'Malaysia Top' },
      { url: 'https://itunes.apple.com/us/rss/topsongs/limit=8/json', tag: 'Global Hit' }
    ];

    for (const feed of feeds) {
      try {
        const res = await fetchWithTimeout(feed.url, 7000);
        if (!res.ok) continue;
        const data = await res.json();
        const entries = data?.feed?.entry || [];
        if (entries.length) {
          return entries.slice(0, 8).map((entry) => {
            const title = entry['im:name']?.label || 'Top Hit';
            const artist = entry['im:artist']?.label || 'Artist';
            const imgs = entry['im:image'] || [];
            const rawImg = imgs[imgs.length - 1]?.label || '';
            return {
              title,
              artist,
              tag: feed.tag,
              cover: upgradeItunesArt(rawImg),
              query: `${title} ${artist}`
            };
          });
        }
      } catch (_) {}
    }
    return [];
  }

  // ==========================================
  // 3. PRIMARY 320KBPS AAC SEARCH (JioSaavn + Audius)
  // ==========================================
  function pickSaavnStream(downloadUrls) {
    if (!Array.isArray(downloadUrls) || !downloadUrls.length) return '';
    const order = ['320kbps', '160kbps', '96kbps', '48kbps'];
    for (const q of order) {
      const match = downloadUrls.find((d) => d.quality === q);
      const link = match?.url || match?.link;
      if (link) return toHttps(link);
    }
    const last = downloadUrls[downloadUrls.length - 1];
    return toHttps(last?.url || last?.link || '');
  }

  function pickSaavnImage(images) {
    if (!Array.isArray(images) || !images.length) return FALLBACK_COVER;
    const best = images.find((i) => i.quality === '500x500') || images[images.length - 1];
    return toHttps(best?.url || best?.link || '') || FALLBACK_COVER;
  }

  async function searchSaavn(query) {
    for (const base of SAAVN_ENDPOINTS) {
      try {
        const res = await fetchWithTimeout(`${base}?query=${encodeURIComponent(query)}&page=0&limit=15`, 9000);
        if (!res.ok) continue;

        const json = await res.json();
        const results = json?.data?.results || json?.results || [];
        const tracks = results
          .map((item) => {
            const streamUrl = pickSaavnStream(item.downloadUrl);
            if (!streamUrl) return null;
            const artistStr =
              item.artists?.primary?.map((a) => a.name).join(', ') ||
              item.primaryArtists ||
              'Unknown Artist';
            return {
              id: `saavn-${item.id}`,
              source: 'saavn',
              title: decodeHtml(item.name || item.title || 'Unknown Title'),
              artist: decodeHtml(artistStr),
              cover: pickSaavnImage(item.image),
              duration: Number(item.duration || 0),
              streamUrl
            };
          })
          .filter(Boolean);

        if (tracks.length) return tracks;
      } catch (_) {}
    }
    return [];
  }

  async function searchAudius(query) {
    for (const host of AUDIUS_HOSTS) {
      try {
        const res = await fetchWithTimeout(
          `${host}/v1/tracks/search?query=${encodeURIComponent(query)}&app_name=ByteMusic`,
          8000
        );
        if (!res.ok) continue;

        const json = await res.json();
        const items = json?.data || [];
        const tracks = items
          .filter((t) => t.id && t.is_streamable !== false)
          .slice(0, 12)
          .map((t) => ({
            id: `audius-${t.id}`,
            source: 'saavn',
            title: t.title || 'Unknown Title',
            artist: t.user?.name || 'Audius Artist',
            cover: toHttps(t.artwork?.['480x480'] || t.artwork?.['150x150']) || FALLBACK_COVER,
            duration: Number(t.duration || 0),
            streamUrl: `${host}/v1/tracks/${encodeURIComponent(t.id)}/stream?app_name=ByteMusic`
          }));

        if (tracks.length) return tracks;
      } catch (_) {}
    }
    return [];
  }

  async function searchYoutubeFallback(query) {
    for (const host of PIPED_INSTANCES) {
      try {
        const res = await fetchWithTimeout(`${host}/search?q=${encodeURIComponent(query)}&filter=music_songs`, 6000);
        if (!res.ok) continue;
        const data = await res.json();
        const items = (data.items || []).filter((i) => i.url?.includes('/watch?v='));
        if (items.length) {
          return items.slice(0, 12).map((i) => {
            const vid = i.url.split('v=')[1]?.split('&')[0];
            return {
              id: vid,
              source: 'youtube',
              title: i.title || 'YouTube Track',
              artist: i.uploaderName || 'YouTube',
              cover: toHttps(i.thumbnail) || FALLBACK_COVER,
              duration: Number(i.duration || 0)
            };
          });
        }
      } catch (_) {}
    }
    return [];
  }

  async function searchTracks(query, enginePref = 'hybrid') {
    if (enginePref === 'youtube') {
      return searchYoutubeFallback(query);
    }
    const saavnTracks = await searchSaavn(query);
    if (saavnTracks.length) return saavnTracks;

    const audiusTracks = await searchAudius(query);
    if (audiusTracks.length) return audiusTracks;

    return searchYoutubeFallback(query);
  }

  // ==========================================
  // 4. SYNCED LYRICS (LRCLIB)
  // ==========================================
  function parseLRC(lrcText) {
    if (!lrcText) return [];
    const lines = lrcText.split(/\r?\n/);
    const parsed = [];
    const timeRegex = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;

    for (const rawLine of lines) {
      const matches = [...rawLine.matchAll(timeRegex)];
      if (!matches.length) continue;
      const text = rawLine.replace(timeRegex, '').trim();
      for (const m of matches) {
        const min = parseInt(m[1], 10);
        const sec = parseInt(m[2], 10);
        const ms = m[3] ? parseInt(m[3].padEnd(3, '0'), 10) : 0;
        const time = min * 60 + sec + ms / 1000;
        parsed.push({
          time,
          text: text || '•••',
          isInterlude: !text
        });
      }
    }
    return parsed.sort((a, b) => a.time - b.time);
  }

  async function fetchLyrics(title, artist, duration) {
    const cleanTitle = title.replace(/\(.*?\)|\[.*?\]/g, '').trim();
    const params = new URLSearchParams({
      track_name: cleanTitle,
      artist_name: artist.split(',')[0].trim()
    });
    if (duration > 0) params.set('duration', Math.round(duration));

    try {
      const res = await fetchWithTimeout(`https://lrclib.net/api/get?${params.toString()}`, 6000);
      if (res.ok) {
        const data = await res.json();
        if (data.syncedLyrics) return { type: 'synced', lines: parseLRC(data.syncedLyrics) };
        if (data.plainLyrics) return { type: 'plain', text: data.plainLyrics };
      }
    } catch (_) {}

    const candidates = await searchLyricsCandidates(`${cleanTitle} ${artist.split(',')[0]}`);
    const best = candidates.find((c) => c.hasSynced) || candidates[0];
    if (best?.hasSynced) return { type: 'synced', lines: parseLRC(best.syncedLyrics) };
    if (best?.plainLyrics) return { type: 'plain', text: best.plainLyrics };

    throw new Error('Lyrics not found');
  }

  async function searchLyricsCandidates(query) {
    try {
      const res = await fetchWithTimeout(`https://lrclib.net/api/search?q=${encodeURIComponent(query)}`, 6000);
      if (!res.ok) return [];
      const list = await res.json();
      return (list || []).slice(0, 15).map((item) => ({
        trackName: item.trackName,
        artistName: item.artistName,
        duration: Number(item.duration || 0),
        syncedLyrics: item.syncedLyrics || '',
        plainLyrics: item.plainLyrics || '',
        hasSynced: Boolean(item.syncedLyrics)
      }));
    } catch (_) {
      return [];
    }
  }

  return {
    FALLBACK_COVER,
    fetchHdArtwork,
    fetchTrendingTopPicks,
    searchTracks,
    fetchLyrics,
    searchLyricsCandidates,
    parseLRC
  };
})();
