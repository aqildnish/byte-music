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

  const PIPED_INSTANCES = [
    'https://pipedapi.kavin.rocks',
    'https://api.piped.private.coffee',
    'https://pipedapi.adminforge.de'
  ];

  const YT_CACHE_KEY = 'bytemusic_yt_search_cache_v2';
  const ARCHIVE_LICENSE_RE = /(creativecommons\.org\/licenses|creativecommons\.org\/publicdomain|creative\s+commons|public[\s-]?domain|cc0|cc[-_ ]by)/i;
  const AUDIO_FORMAT_RE = /\.(flac|alac|wav|aiff?|mp3|m4a|ogg|opus)$/i;
  const LOSSLESS_FORMAT_RE = /\.(flac|alac|wav|aiff?)$/i;
  const PENCARI_API = '/api/pencari';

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
      const res = await fetchWithTimeout(`https://itunes.apple.com/search?term=${q}&country=MY&entity=song&limit=3`, {}, 5500);
      if (!res.ok) return fallbackUrl;
      const data = await res.json();
      const matches = rankSearchResults(`${cleanTitle} ${artist}`, (data.results || []).map((item) => ({
        ...item,
        title: item.trackName,
        artist: item.artistName
      })));
      const hit = matches[0];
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
        provider: 'Apple Music',
        providerUrl: `https://music.apple.com/search?term=${encodeURIComponent(`${title} ${artist}`)}`,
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
      fetchWithTimeout(`https://itunes.apple.com/search?term=${q}&country=MY&entity=musicArtist&limit=3`, {}, 6000),
      fetchWithTimeout(`https://itunes.apple.com/search?term=${q}&country=MY&entity=song&limit=20`, {}, 6000),
      fetchWithTimeout(`https://itunes.apple.com/search?term=${q}&country=MY&entity=album&limit=16`, {}, 6000)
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
        .filter((s) => s.trackName && (!artistInfo.artistId || s.artistId === artistInfo.artistId))
        .slice(0, 10)
        .map((s) => ({
          id: `itunes-song-${s.trackId}`,
          source: 'itunes-meta',
          provider: 'Apple Music',
          providerUrl: toHttps(s.trackViewUrl),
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
        .filter((al) => al.collectionName && (!artistInfo.artistId || al.artistId === artistInfo.artistId))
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
      `https://itunes.apple.com/lookup?id=${encodeURIComponent(collectionId)}&country=MY&entity=song`,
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
        provider: 'Apple Music',
        providerUrl: toHttps(s.trackViewUrl),
        title: s.trackName,
        artist: s.artistName || 'Artist',
        cover: upgradeItunesArt(s.artworkUrl100),
        duration: Math.round((s.trackTimeMillis || 0) / 1000)
      }));
  }

  // ==========================================
  // 3. LICENSED FULL-TRACK SEARCH
  // ==========================================
  const JUNK_VERSION_REGEX =
    /\b(instrumental|karaoke|ringtone|8d audio|slowed|reverb|nightcore|sped up|backing track|tribute to|originally performed|made famous by|cover version|piano version|guitar version|music box|lullaby)\b/i;

  function normalizeText(str) {
    return (str || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/\(.*?\)|\[.*?\]/g, ' ')
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function scoreSearchMatch(track, rawQuery) {
    const query = normalizeText(rawQuery);
    const title = normalizeText(track.title);
    const artist = normalizeText(track.artist);
    if (!query || !title) return 0;
    if (title === query) return 1000;
    if (title.startsWith(query)) return 850;
    if (title.includes(query)) return 700;
    if (artist === query) return 650;
    if (artist.includes(query)) return 500;

    const tokens = query.split(' ').filter((token) => token.length > 1);
    if (!tokens.length) return 0;
    let matched = 0;
    let score = 0;
    for (const token of tokens) {
      if (title.split(' ').some((word) => word.startsWith(token))) {
        matched++;
        score += 3;
      } else if (title.includes(token)) {
        matched++;
        score += 2;
      } else if (artist.includes(token)) {
        matched++;
        score += 1;
      }
    }
    const coverage = matched / tokens.length;
    if (coverage < (tokens.length > 1 ? 0.67 : 1)) return 0;
    return Math.round((score / (tokens.length * 3)) * 450);
  }

  function rankSearchResults(query, tracks) {
    return tracks
      .map((track, index) => ({ track, index, score: scoreSearchMatch(track, query) }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .map((entry) => entry.track);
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

    let score = 0;

    if (aNorm === qNorm) score += 140;
    else if (aNorm.includes(qNorm)) score += 100;

    if (tNorm === qNorm) score += 140;
    else if (tNorm.startsWith(qNorm)) score += 95;
    else if (tNorm.includes(qNorm)) score += 75;

    const qTokens = qNorm.split(' ').filter((w) => w.length > 1);
    let matchedTokens = 0;
    for (const tok of qTokens) {
      if (tNorm.includes(tok)) {
        score += 22;
        matchedTokens++;
      } else if (aNorm.includes(tok)) {
        score += 20;
        matchedTokens++;
      }
    }

    if (qTokens.length > 0 && matchedTokens === qTokens.length) {
      score += 50;
    }

    if (qTokens.length > 0 && matchedTokens === 0 && !combined.includes(qNorm)) {
      score -= 100;
    }

    return score;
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
      const res = await fetchWithTimeout(`/api/yt-search?q=${encodeURIComponent(query)}${keyParam}`, {}, 5000);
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
          `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&maxResults=30&q=${encodeURIComponent(query)}&key=${encodeURIComponent(customApiKey)}`,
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
      const attempts = await Promise.allSettled(
        PIPED_INSTANCES.map(async (host) => {
          const res = await fetchWithTimeout(
            `${host}/search?q=${encodeURIComponent(query)}&filter=videos`,
            {},
            3500
          );
          if (!res.ok) return [];
          const data = await res.json();
          return (data.items || [])
            .filter((item) => item.url?.includes('/watch?v='))
            .slice(0, 30)
            .map((item) => ({
              id: item.url.split('v=')[1]?.split('&')[0],
              source: 'youtube',
              title: item.title || 'YouTube Audio',
              artist: item.uploaderName || 'YouTube',
              cover: toHttps(item.thumbnail) || FALLBACK_COVER,
              duration: Number(item.duration || 0)
            }))
            .filter((track) => track.id);
        })
      );
      tracks = attempts.find((attempt) => attempt.status === 'fulfilled' && attempt.value.length)?.value || [];
    }

    tracks = rankSearchResults(query, tracks);
    if (tracks.length) setCachedYtSearch(normalized, tracks);
    return tracks;
  }

  async function searchLicensedFullTracks(query, qualityPreference = 'standard') {
    const cleanQuery = (query || '').trim();
    if (!cleanQuery) return [];

    try {
      const params = new URLSearchParams({
        q: `"${cleanQuery.replace(/(["\\])/g, '\\$1')}" AND mediatype:audio`,
        fl: 'identifier,title,creator,description',
        rows: '50',
        page: '1',
        output: 'json'
      });
      const searchRes = await fetchWithTimeout(
        `https://archive.org/advancedsearch.php?${params.toString()}`,
        {},
        3000
      );
      if (!searchRes.ok) return [];
      const searchData = await searchRes.json();
      const docs = (searchData.response?.docs || []).filter((doc) => doc.identifier);

      const settled = await Promise.allSettled(docs.slice(0, 12).map(async (doc) => {
        const metadataRes = await fetchWithTimeout(
          `https://archive.org/metadata/${encodeURIComponent(doc.identifier)}`,
          {},
          3500
        );
        if (!metadataRes.ok) return [];
        const metadata = await metadataRes.json();
        const license = [
          metadata.metadata?.licenseurl,
          metadata.metadata?.rights,
          metadata.metadata?.license
        ].filter(Boolean).join(' ');
        if (!ARCHIVE_LICENSE_RE.test(license)) return [];

        const files = (metadata.files || [])
          .filter((file) => AUDIO_FORMAT_RE.test(file.name || ''))
          .filter((file) => !file.length || Number(file.length) >= 60);
        const creator = Array.isArray(doc.creator) ? doc.creator.join(', ') : (doc.creator || '');
        return files.map((file) => {
          const filename = String(file.name || '').split('/').map(encodeURIComponent).join('/');
          const extension = String(file.name || '').match(/\.([^.]+)$/)?.[1].toLowerCase() || '';
          const trackTitle = String(file.name || '').split('/').pop().replace(/\.[^.]+$/, '');
          const format = extension === 'm4a' ? 'AAC'
            : extension === 'opus' ? 'OPUS'
              : extension.toUpperCase();
          const archiveUrl = `https://archive.org/details/${encodeURIComponent(doc.identifier)}`;
          const licenseUrl = /^https?:\/\//i.test(metadata.metadata?.licenseurl || '')
            ? metadata.metadata.licenseurl
            : archiveUrl;
          return {
            id: `archive-${doc.identifier}-${file.name}`,
            source: 'internet-archive',
            provider: 'Internet Archive',
            title: normalizeArchiveTrackTitle(trackTitle) || doc.title || 'Open-licensed recording',
            artist: creator || 'Internet Archive',
            archiveCreator: creator,
            cover: `https://archive.org/services/img/${encodeURIComponent(doc.identifier)}`,
            duration: Number(file.length || 0),
            streamUrl: `https://archive.org/download/${encodeURIComponent(doc.identifier)}/${filename}`,
            losslessFormat: LOSSLESS_FORMAT_RE.test(file.name || '') ? format : '',
            audioFormat: format,
            license,
            licenseUrl,
            archiveUrl
          };
        });
      }));

      const tracks = settled
        .filter((result) => result.status === 'fulfilled')
        .flatMap((result) => result.value)
        .filter((track) => scoreTrackMatch(track, cleanQuery) >= 90)
        .sort((a, b) => {
          const matchScore = scoreTrackMatch(b, cleanQuery) - scoreTrackMatch(a, cleanQuery);
          if (matchScore) return matchScore;
          const standardPriority = { mp3: 0, aac: 1, ogg: 2, opus: 3, flac: 4, alac: 5, wav: 6, aiff: 7 };
          const losslessPriority = { flac: 0, alac: 1, wav: 2, aiff: 3, mp3: 4, aac: 5, ogg: 6, opus: 7 };
          const priority = qualityPreference === 'lossless' ? losslessPriority : standardPriority;
          const aExtension = String(a.audioFormat || '').toLowerCase();
          const bExtension = String(b.audioFormat || '').toLowerCase();
          return (priority[aExtension] ?? 9) - (priority[bExtension] ?? 9);
        });
      const seen = new Set();
      return tracks
        .filter((track) => {
          const key = `${normalizeArchiveTrackTitle(track.title)}|${normalizeText(track.artist)}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .slice(0, 30);
    } catch (_) {
      return [];
    }
  }

  async function searchPencariTracks(query) {
    const cleanQuery = (query || '').trim();
    if (!cleanQuery) return [];
    try {
      const res = await fetchWithTimeout(
        `${PENCARI_API}-search?q=${encodeURIComponent(cleanQuery)}`,
        {},
        7000
      );
      if (!res.ok) return [];
      const data = await res.json();
      const tracks = (data.items || [])
        .filter((item) => item.id && (item.name || item.title))
        .map((item) => ({
          id: `pencari-${item.id}`,
          streamId: item.id,
          source: 'pencari',
          provider: 'PencariMusic',
          title: decodeHtml(item.name || item.title),
          artist: decodeHtml(item.artist || item.description || 'PencariMusic'),
          cover: toHttps(item.poster || item.background) || FALLBACK_COVER,
          duration: parseTrackDuration(item.duration || item.runtime)
        }));
      return rankSearchResults(cleanQuery, tracks);
    } catch (_) {
      return [];
    }
  }

  async function resolvePencariStreams(streamId) {
    if (!/^pm_[a-z0-9._-]+$/i.test(String(streamId || ''))) return [];
    try {
      const res = await fetchWithTimeout(
        `${PENCARI_API}-stream?id=${encodeURIComponent(streamId)}`,
        {},
        7000
      );
      if (!res.ok) return [];
      const data = await res.json();
      return (data.urls || [])
        .filter((url) => typeof url === 'string' && /^https:\/\//i.test(url));
    } catch (_) {
      return [];
    }
  }

  function parseTrackDuration(value) {
    if (Number.isFinite(Number(value)) && Number(value) > 0) return Number(value);
    if (typeof value !== 'string') return 0;
    const parts = value.split(':').map((part) => Number(part));
    if (parts.some((part) => !Number.isFinite(part))) return 0;
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    return 0;
  }

  function normalizeArchiveTrackTitle(title) {
    return normalizeText(String(title || '')
      .replace(/\.(flac|alac|wav|aiff?|mp3|m4a|ogg|opus)$/i, '')
      .replace(/^(?:(?:cd|disc)\s*\d+[\s._-]*)?\d{1,3}[\s._-]+/i, ''));
  }

  async function searchYoutubeVideos(query, customApiKey = '') {
    const videos = await searchYoutubeTracks(`${query.trim()} music video`, customApiKey);
    return videos.map((track) => ({ ...track, mediaType: 'video' }));
  }

  async function fetchYoutubeVideoDetails(videoId, customApiKey) {
    if (!videoId || !customApiKey) {
      throw new Error('Add a YouTube Data API key in Settings to load video details and comments.');
    }
    const key = encodeURIComponent(customApiKey);
    const [videoRes, commentsRes] = await Promise.all([
      fetchWithTimeout(
        `https://www.googleapis.com/youtube/v3/videos?part=snippet,statistics,contentDetails&id=${encodeURIComponent(videoId)}&key=${key}`,
        {},
        8000
      ),
      fetchWithTimeout(
        `https://www.googleapis.com/youtube/v3/commentThreads?part=snippet&videoId=${encodeURIComponent(videoId)}&order=relevance&maxResults=8&textFormat=plainText&key=${key}`,
        {},
        8000
      ).catch(() => null)
    ]);

    if (!videoRes.ok) throw new Error('YouTube video details are unavailable. Check the API key and quota.');
    const videoData = await videoRes.json();
    const video = videoData.items?.[0];
    if (!video) throw new Error('YouTube returned no details for this video.');

    let comments = [];
    let commentsUnavailable = false;
    if (commentsRes?.ok) {
      try {
        const commentData = await commentsRes.json();
        commentsUnavailable = Boolean(commentData.error);
        comments = (commentData.items || []).map((item) => {
          const comment = item.snippet?.topLevelComment?.snippet || {};
          return {
            author: comment.authorDisplayName || 'YouTube user',
            text: comment.textDisplay || '',
            likeCount: Number(comment.likeCount || 0),
            publishedAt: comment.publishedAt || ''
          };
        });
      } catch (_) {
        commentsUnavailable = true;
      }
    } else {
      commentsUnavailable = true;
    }

    return {
      snippet: video.snippet || {},
      statistics: video.statistics || {},
      contentDetails: video.contentDetails || {},
      comments,
      commentsUnavailable
    };
  }

  async function searchDualCatalog(query, customApiKey = '', qualityPreference = 'standard') {
    const [pencariRes, youtubeRes, licensedRes, videoRes] = await Promise.allSettled([
      searchPencariTracks(query),
      searchYoutubeTracks(query, customApiKey),
      searchLicensedFullTracks(query, qualityPreference),
      searchYoutubeVideos(query, customApiKey)
    ]);

    const pencari = pencariRes.status === 'fulfilled' ? rankSearchResults(query, pencariRes.value) : [];
    const youtube = youtubeRes.status === 'fulfilled' ? youtubeRes.value : [];
    const licensed = licensedRes.status === 'fulfilled' ? licensedRes.value : [];

    return {
      pencari,
      licensed,
      youtube,
      videos: videoRes.status === 'fulfilled' ? rankSearchResults(query, videoRes.value) : []
    };
  }

  async function searchTracks(query, enginePref = 'hybrid', customApiKey = '') {
    if (enginePref === 'pencari') {
      return searchPencariTracks(query);
    }
    if (enginePref === 'youtube') {
      return searchYoutubeTracks(query, customApiKey);
    }
    return searchLicensedFullTracks(query);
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

    const lyricsArtist = artist.split(',')[0].replace(/- Topic/i, '').trim();
    try {
      const res = await fetchWithTimeout(
        `https://api.lyrics.ovh/v1/${encodeURIComponent(lyricsArtist)}/${encodeURIComponent(cleanTitle || title)}`,
        {},
        6000
      );
      if (res.ok) {
        const data = await res.json();
        if (data.lyrics?.trim()) return { type: 'plain', text: data.lyrics.trim() };
      }
    } catch (_) {}

    const candidates = await searchLyricsCandidates(`${cleanTitle || title} ${lyricsArtist}`);
    const rankedCandidates = rankSearchResults(
      `${cleanTitle || title} ${lyricsArtist}`,
      candidates.map((candidate) => ({
        ...candidate,
        title: candidate.trackName,
        artist: candidate.artistName
      }))
    );
    const best = rankedCandidates.find((candidate) => candidate.hasSynced) || rankedCandidates[0];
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
    searchLicensedFullTracks,
    searchPencariTracks,
    resolvePencariStreams,
    searchYoutubeTracks,
    searchDualCatalog,
    searchTracks,
    searchYoutubeVideos,
    fetchYoutubeVideoDetails,
    fetchLyrics,
    searchLyricsCandidates,
    parseLRC
  };
})();
