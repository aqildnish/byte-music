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

  const SAAVN_BASES = [
    'https://saavn.sumit.co/api',
    'https://saavn-api-sigma.vercel.app/api'
  ];

  const AUDIUS_HOSTS = [
    'https://discoveryprovider.audius.co',
    'https://discoveryprovider2.audius.co',
    'https://discoveryprovider3.audius.co'
  ];

  const PIPED_INSTANCES = [
    'https://pipedapi.kavin.rocks',
    'https://api.piped.private.coffee',
    'https://pipedapi.adminforge.de'
  ];

  const YT_CACHE_KEY = 'bytemusic_yt_search_cache_v1';

  const CURATED_CHARTS = [
    {
      id: 'chart-malaysia',
      title: 'Malaysia Top 25',
      subtitle: 'Most played tracks across Malaysia right now',
      tag: 'Malaysia Top',
      gradient: 'from-amber-500 to-red-800',
      feedUrl: 'https://itunes.apple.com/my/rss/topsongs/limit=25/json'
    },
    {
      id: 'chart-global',
      title: 'Global Hits 25',
      subtitle: 'Worldwide chart-toppers and viral singles',
      tag: 'Global Top',
      gradient: 'from-[#fa243c] to-rose-950',
      feedUrl: 'https://itunes.apple.com/us/rss/topsongs/limit=25/json'
    },
    {
      id: 'chart-kpop',
      title: 'K-Pop Essentials',
      subtitle: 'Trending Korean pop & idol releases',
      tag: 'K-Pop',
      gradient: 'from-fuchsia-600 to-purple-950',
      feedUrl: 'https://itunes.apple.com/us/rss/topsongs/limit=25/genre=51/json'
    },
    {
      id: 'chart-pop',
      title: 'Billboard Pop',
      subtitle: 'Today’s biggest mainstream pop anthems',
      tag: 'Pop Hits',
      gradient: 'from-sky-500 to-indigo-950',
      feedUrl: 'https://itunes.apple.com/gb/rss/topsongs/limit=25/genre=14/json'
    },
    {
      id: 'chart-rnb',
      title: 'R&B / Soul Chill',
      subtitle: 'Smooth vocals, late-night R&B & soul',
      tag: 'R&B / Soul',
      gradient: 'from-emerald-500 to-teal-950',
      feedUrl: 'https://itunes.apple.com/us/rss/topsongs/limit=25/genre=15/json'
    },
    {
      id: 'chart-jpop',
      title: 'J-Pop & Anime',
      subtitle: 'Top Japanese chart hits and anime themes',
      tag: 'J-Pop',
      gradient: 'from-orange-500 to-zinc-900',
      feedUrl: 'https://itunes.apple.com/jp/rss/topsongs/limit=25/genre=27/json'
    }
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

  async function fetchWithTimeout(url, options = {}, ms = 6500) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    try {
      return await fetch(url, { ...options, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchHdArtwork(title, artist, fallbackUrl) {
    try {
      const cleanTitle = title.replace(/\(.*?\)|\[.*?\]|\|.*/g, '').trim();
      const q = encodeURIComponent(`${cleanTitle} ${artist}`.trim());
      const res = await fetchWithTimeout(`https://itunes.apple.com/search?term=${q}&entity=song&limit=3`, {}, 5500);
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
  // 1. CURATED CHART CARDS & LIVE PLAYLIST TRACKS
  // ==========================================
  async function fetchChartEntries(feedUrl) {
    const res = await fetchWithTimeout(feedUrl, {}, 7000);
    if (!res.ok) return [];
    const data = await res.json();
    const entries = data?.feed?.entry || [];
    return entries.map((entry, idx) => {
      const title = entry['im:name']?.label || 'Chart Hit';
      const artist = entry['im:artist']?.label || 'Artist';
      const imgs = entry['im:image'] || [];
      const rawImg = imgs[imgs.length - 1]?.label || '';
      const rawId = entry.id?.attributes?.['im:id'] || `${idx}-${title}`;
      return {
        id: `chart-song-${rawId}`,
        source: 'itunes-meta',
        title,
        artist,
        cover: upgradeItunesArt(rawImg),
        duration: 0
      };
    });
  }

  async function fetchCuratedCategoryCards() {
    const settled = await Promise.allSettled(
      CURATED_CHARTS.map(async (chart) => {
        const tracks = await fetchChartEntries(chart.feedUrl);
        return {
          ...chart,
          cover: tracks[0]?.cover || FALLBACK_COVER,
          featuredTrack: tracks[0] ? `${tracks[0].title} • ${tracks[0].artist}` : chart.subtitle,
          tracks
        };
      })
    );

    return settled.map((res, idx) => {
      if (res.status === 'fulfilled') return res.value;
      return {
        ...CURATED_CHARTS[idx],
        cover: FALLBACK_COVER,
        featuredTrack: CURATED_CHARTS[idx].subtitle,
        tracks: []
      };
    });
  }

  // ==========================================
  // 2. ARTIST PROFILE & ALBUM DISCOGRAPHY
  // ==========================================
  async function fetchArtistProfile(artistName) {
    const primaryArtist = artistName
      .split(/,|&|\bfeat\.?\b|\bft\.?\b/i)[0]
      .replace(/- Topic/i, '')
      .trim();

    const q = encodeURIComponent(primaryArtist);
    const [artistRes, songsRes, albumsRes] = await Promise.allSettled([
      fetchWithTimeout(`https://itunes.apple.com/search?term=${q}&entity=musicArtist&limit=3`, {}, 6000),
      fetchWithTimeout(`https://itunes.apple.com/search?term=${q}&entity=song&limit=20`, {}, 6000),
      fetchWithTimeout(`https://itunes.apple.com/search?term=${q}&entity=album&limit=16`, {}, 6000)
    ]);

    let artistInfo = { name: primaryArtist, genre: 'Artist', artistId: null };
    if (artistRes.status === 'fulfilled' && artistRes.value.ok) {
      const aData = await artistRes.value.json();
      const exact =
        (aData.results || []).find((a) => a.artistName?.toLowerCase() === primaryArtist.toLowerCase()) ||
        aData.results?.[0];
      if (exact) {
        artistInfo = {
          name: exact.artistName || primaryArtist,
          genre: exact.primaryGenreName || 'Artist',
          artistId: exact.artistId || null
        };
      }
    }

    let topSongs = [];
    if (songsRes.status === 'fulfilled' && songsRes.value.ok) {
      const sData = await songsRes.value.json();
      topSongs = (sData.results || [])
        .filter((s) => s.trackName)
        .slice(0, 10)
        .map((s) => ({
          id: `itunes-song-${s.trackId}`,
          source: 'itunes-meta',
          title: s.trackName,
          artist: s.artistName || artistInfo.name,
          cover: upgradeItunesArt(s.artworkUrl100),
          duration: Math.round((s.trackTimeMillis || 0) / 1000)
        }));
    }

    let albums = [];
    if (albumsRes.status === 'fulfilled' && albumsRes.value.ok) {
      const alData = await albumsRes.value.json();
      albums = (alData.results || [])
        .filter((al) => al.collectionName)
        .map((al) => ({
          collectionId: al.collectionId,
          title: al.collectionName,
          artist: al.artistName || artistInfo.name,
          cover: upgradeItunesArt(al.artworkUrl100),
          trackCount: al.trackCount || 1,
          releaseYear: al.releaseDate ? al.releaseDate.slice(0, 4) : '',
          type: (al.trackCount || 1) <= 3 || / - Single$/i.test(al.collectionName) ? 'Single' : 'Album'
        }));
    }

    const heroCover = topSongs[0]?.cover || albums[0]?.cover || FALLBACK_COVER;
    return {
      ...artistInfo,
      heroCover,
      topSongs,
      albums
    };
  }

  async function fetchAlbumTracks(collectionId) {
    const res = await fetchWithTimeout(
      `https://itunes.apple.com/lookup?id=${encodeURIComponent(collectionId)}&entity=song`,
      {},
      6500
    );
    if (!res.ok) return [];
    const data = await res.json();
    return (data.results || [])
      .filter((r) => r.wrapperType === 'track' && r.trackName)
      .map((s) => ({
        id: `itunes-song-${s.trackId}`,
        source: 'itunes-meta',
        title: s.trackName,
        artist: s.artistName || 'Artist',
        cover: upgradeItunesArt(s.artworkUrl100),
        duration: Math.round((s.trackTimeMillis || 0) / 1000)
      }));
  }

  // ==========================================
  // 3. OFFICIAL MUSIC ENGINE (ARTIST + SONG ENDPOINTS + STRICT RANKING)
  // ==========================================
  const JUNK_VERSION_REGEX =
    /\b(instrumental|karaoke|ringtone|8d audio|slowed|reverb|nightcore|sped up|backing track|tribute to|originally performed|made famous by|cover version|piano version|guitar version|music box|lullaby)\b/i;

  function normalizeText(str) {
    return (str || '')
      .toLowerCase()
      .replace(/\(.*?\)|\[.*?\]/g, ' ')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function scoreTrackMatch(track, rawQuery) {
    const qNorm = normalizeText(rawQuery);
    const tNorm = normalizeText(track.title);
    const aNorm = normalizeText(track.artist);
    const combined = `${tNorm} ${aNorm}`.trim();

    if (!qNorm) return 0;

    const userWantsJunk = JUNK_VERSION_REGEX.test(rawQuery);
    if (!userWantsJunk && (JUNK_VERSION_REGEX.test(track.title) || JUNK_VERSION_REGEX.test(track.artist))) {
      return -100;
    }

    let score = track.isArtistTopHit ? 50 : 0;

    // Exact or strong artist match (crucial when searching "justin bieber")
    if (aNorm === qNorm) score += 130;
    else if (aNorm.includes(qNorm)) score += 95;

    // Exact or strong title match
    if (tNorm === qNorm) score += 130;
    else if (tNorm.startsWith(qNorm)) score += 90;
    else if (tNorm.includes(qNorm)) score += 70;

    const qTokens = qNorm.split(' ').filter((w) => w.length > 1);
    let matchedTokens = 0;
    for (const tok of qTokens) {
      if (tNorm.includes(tok)) {
        score += 20;
        matchedTokens++;
      } else if (aNorm.includes(tok)) {
        score += 18;
        matchedTokens++;
      }
    }

    if (qTokens.length > 0 && matchedTokens === qTokens.length) {
      score += 45;
    }

    if (qTokens.length > 0 && matchedTokens === 0 && !combined.includes(qNorm)) {
      score -= 80;
    }

    return score;
  }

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

  function mapSaavnSongItem(item, isArtistTopHit = false) {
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
      streamUrl,
      isArtistTopHit
    };
  }

  // Fetches official top songs directly from the matched Artist ID (fixes artist searches like "Justin Bieber")
  async function searchSaavnArtistSongs(query) {
    const qNorm = normalizeText(query);
    if (!qNorm) return [];

    for (const base of SAAVN_BASES) {
      try {
        const artistRes = await fetchWithTimeout(
          `${base}/search/artists?query=${encodeURIComponent(query)}&page=0&limit=5`,
          {},
          5500
        );
        if (!artistRes.ok) continue;
        const artistJson = await artistRes.json();
        const artists = artistJson?.data?.results || [];
        const matchedArtist = artists.find((a) => {
          const aName = normalizeText(a.name);
          return aName === qNorm || aName.includes(qNorm) || qNorm.includes(aName);
        });

        if (!matchedArtist?.id) continue;

        const songsRes = await fetchWithTimeout(
          `${base}/artists/${encodeURIComponent(matchedArtist.id)}/songs?page=0&sortBy=popularity&sortOrder=desc`,
          {},
          6500
        );
        if (!songsRes.ok) continue;
        const songsJson = await songsRes.json();
        const songs = songsJson?.data?.songs || songsJson?.data?.results || [];
        const mapped = songs.map((s) => mapSaavnSongItem(s, true)).filter(Boolean);
        if (mapped.length) return mapped;
      } catch (_) {}
    }
    return [];
  }

  async function searchSaavnSongs(query) {
    for (const base of SAAVN_BASES) {
      try {
        const res = await fetchWithTimeout(
          `${base}/search/songs?query=${encodeURIComponent(query)}&page=0&limit=25`,
          {},
          6500
        );
        if (!res.ok) continue;

        const json = await res.json();
        const results = json?.data?.results || json?.results || [];
        const tracks = results.map((item) => mapSaavnSongItem(item, false)).filter(Boolean);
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
          {},
          6500
        );
        if (!res.ok) continue;

        const json = await res.json();
        const items = json?.data || [];
        const tracks = items
          .filter((t) => t.id && t.is_streamable !== false)
          .slice(0, 15)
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

  async function searchOfficialTracks(query) {
    const [artistSongsRes, songSearchRes, audiusRes] = await Promise.allSettled([
      searchSaavnArtistSongs(query),
      searchSaavnSongs(query),
      searchAudius(query)
    ]);

    const artistSongs = artistSongsRes.status === 'fulfilled' ? artistSongsRes.value : [];
    const songMatches = songSearchRes.status === 'fulfilled' ? songSearchRes.value : [];
    const audiusMatches = audiusRes.status === 'fulfilled' ? audiusRes.value : [];

    const combined = [...artistSongs, ...songMatches, ...audiusMatches];

    const ranked = combined
      .map((t) => ({ track: t, score: scoreTrackMatch(t, query) }))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((item) => item.track);

    const seen = new Set();
    return ranked
      .filter((t) => {
        const key = `${normalizeText(t.title)}|${normalizeText(t.artist)}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 15);
  }

  // ==========================================
  // 4. YOUTUBE SEARCH ENGINE
  // ==========================================
  function getCachedYtSearch(qKey) {
    try {
      const store = JSON.parse(localStorage.getItem(YT_CACHE_KEY) || '{}');
      const entry = store[qKey];
      if (entry && Date.now() - entry.ts < 86400000 && Array.isArray(entry.items)) {
        return entry.items;
      }
    } catch (_) {}
    return null;
  }

  function setCachedYtSearch(qKey, items) {
    if (!items?.length) return;
    try {
      const store = JSON.parse(localStorage.getItem(YT_CACHE_KEY) || '{}');
      const keys = Object.keys(store);
      if (keys.length > 35) delete store[keys[0]];
      store[qKey] = { ts: Date.now(), items };
      localStorage.setItem(YT_CACHE_KEY, JSON.stringify(store));
    } catch (_) {}
  }

  async function searchYoutubeTracks(query, customApiKey = '') {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return [];

    const cached = getCachedYtSearch(normalized);
    if (cached) return cached;

    let tracks = [];

    try {
      const keyParam = customApiKey ? `&key=${encodeURIComponent(customApiKey)}` : '';
      const res = await fetchWithTimeout(`/api/yt-search?q=${encodeURIComponent(query)}${keyParam}`, {}, 7500);
      if (res.ok) {
        const data = await res.json();
        tracks = (data.items || []).map((v) => ({
          id: v.id,
          source: 'youtube',
          title: v.title || 'YouTube Audio',
          artist: v.artist || 'YouTube',
          cover: toHttps(v.cover) || FALLBACK_COVER,
          duration: Number(v.duration || 0)
        }));
      }
    } catch (_) {}

    if (!tracks.length && customApiKey) {
      try {
        const res = await fetchWithTimeout(
          `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&maxResults=12&q=${encodeURIComponent(query)}&key=${encodeURIComponent(customApiKey)}`,
          {},
          7000
        );
        if (res.ok) {
          const data = await res.json();
          tracks = (data.items || [])
            .filter((v) => v.id?.videoId)
            .map((v) => ({
              id: v.id.videoId,
              source: 'youtube',
              title: decodeHtml(v.snippet?.title || 'YouTube Audio'),
              artist: decodeHtml(v.snippet?.channelTitle || 'YouTube'),
              cover: toHttps(v.snippet?.thumbnails?.high?.url || v.snippet?.thumbnails?.medium?.url) || FALLBACK_COVER,
              duration: 0
            }));
        }
      } catch (_) {}
    }

    if (!tracks.length) {
      for (const host of PIPED_INSTANCES) {
        try {
          const res = await fetchWithTimeout(`${host}/search?q=${encodeURIComponent(query)}&filter=videos`, {}, 5000);
          if (!res.ok) continue;
          const data = await res.json();
          const items = (data.items || []).filter((i) => i.url?.includes('/watch?v='));
          if (items.length) {
            tracks = items.slice(0, 12).map((i) => {
              const vid = i.url.split('v=')[1]?.split('&')[0];
              return {
                id: vid,
                source: 'youtube',
                title: i.title || 'YouTube Audio',
                artist: i.uploaderName || 'YouTube',
                cover: toHttps(i.thumbnail) || FALLBACK_COVER,
                duration: Number(i.duration || 0)
              };
            });
            break;
          }
        } catch (_) {}
      }
    }

    if (tracks.length) setCachedYtSearch(normalized, tracks);
    return tracks;
  }

  async function searchDualCatalog(query, customApiKey = '') {
    const [officialRes, youtubeRes] = await Promise.allSettled([
      searchOfficialTracks(query),
      searchYoutubeTracks(query, customApiKey)
    ]);

    return {
      official: officialRes.status === 'fulfilled' ? officialRes.value : [],
      youtube: youtubeRes.status === 'fulfilled' ? youtubeRes.value : []
    };
  }

  async function searchTracks(query, enginePref = 'hybrid', customApiKey = '') {
    if (enginePref === 'youtube') {
      return searchYoutubeTracks(query, customApiKey);
    }
    const official = await searchOfficialTracks(query);
    if (official.length) return official;
    return searchYoutubeTracks(query, customApiKey);
  }

  // ==========================================
  // 5. SYNCED LYRICS (LRCLIB)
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
    const cleanTitle = title
      .replace(/\(.*?\)|\[.*?\]/g, '')
      .replace(/\b(live|acoustic|performance|grammy|grammys|official|video|audio|cover|version)\b/gi, '')
      .replace(/\|.*/g, '')
      .trim();

    const params = new URLSearchParams({
      track_name: cleanTitle || title,
      artist_name: artist.split(',')[0].replace(/- Topic/i, '').trim()
    });
    if (duration > 0) params.set('duration', Math.round(duration));

    try {
      const res = await fetchWithTimeout(`https://lrclib.net/api/get?${params.toString()}`, {}, 6000);
      if (res.ok) {
        const data = await res.json();
        if (data.syncedLyrics) return { type: 'synced', lines: parseLRC(data.syncedLyrics) };
        if (data.plainLyrics) return { type: 'plain', text: data.plainLyrics };
      }
    } catch (_) {}

    const candidates = await searchLyricsCandidates(`${cleanTitle || title} ${artist.split(',')[0]}`);
    const best = candidates.find((c) => c.hasSynced) || candidates[0];
    if (best?.hasSynced) return { type: 'synced', lines: parseLRC(best.syncedLyrics) };
    if (best?.plainLyrics) return { type: 'plain', text: best.plainLyrics };

    throw new Error('Lyrics not found');
  }

  async function searchLyricsCandidates(query) {
    try {
      const res = await fetchWithTimeout(`https://lrclib.net/api/search?q=${encodeURIComponent(query)}`, {}, 6000);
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
    fetchCuratedCategoryCards,
    fetchChartEntries,
    fetchArtistProfile,
    fetchAlbumTracks,
    searchOfficialTracks,
    searchYoutubeTracks,
    searchDualCatalog,
    searchTracks,
    fetchLyrics,
    searchLyricsCandidates,
    parseLRC
  };
})();
