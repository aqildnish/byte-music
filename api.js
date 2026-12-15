window.ByteAPI = (() => {
  const FALLBACK_COVER =
    'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="%23fa243c"/><stop offset="100%" stop-color="%2318181b"/></linearGradient></defs><rect width="512" height="512" fill="url(%23g)"/><circle cx="256" cy="256" r="90" fill="none" stroke="%23ffffff" stroke-opacity="0.25" stroke-width="18"/><circle cx="256" cy="256" r="24" fill="%23ffffff" fill-opacity="0.6"/></svg>';

  const YT_SEARCH_CACHE_KEY = 'bytemusic_yt_search_cache_v1';

  const TRENDING_SEEDS = [
    { query: 'Sabrina Carpenter Espresso', tag: 'GLOBAL POP' },
    { query: 'Lady Gaga Bruno Mars Die With A Smile', tag: 'CHART TOPPER' },
    { query: 'Billie Eilish BIRDS OF A FEATHER', tag: 'ALT POP' },
    { query: 'ROSE Bruno Mars APT', tag: 'VIRAL HIT' },
    { query: 'The Weeknd Timeless', tag: 'R&B / POP' },
    { query: 'Kendrick Lamar luther', tag: 'HIP-HOP' }
  ];

  // ==========================================
  // 1. NETWORK & TEXT HELPERS
  // ==========================================
  async function fetchWithTimeout(url, options = {}, timeoutMs = 6500) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, { ...options, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  function normalizeText(str) {
    return (str || '')
      .toLowerCase()
      .replace(/\(.*?\)|\[.*?\]/g, ' ')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function upgradeItunesArt(url) {
    if (!url) return FALLBACK_COVER;
    return url
      .replace(/^http:\/\//i, 'https://')
      .replace(/\/\d+x\d+bb\./, '/1200x1200bb.');
  }

  // ==========================================
  // 2. HD ARTWORK & DYNAMIC TOP PICKS
  // ==========================================
  async function fetchHdArtwork(title, artist, currentCover = '') {
    if (currentCover && (currentCover.includes('1200x1200bb') || currentCover.includes('1000x1000'))) {
      return currentCover;
    }

    const cleanTitle = title.replace(/\(.*?\)|\[.*?\]/g, '').trim();
    const cleanArtist = artist.replace(/- Topic/i, '').split(',')[0].trim();
    const q = encodeURIComponent(`${cleanTitle} ${cleanArtist}`.trim());

    try {
      const res = await fetchWithTimeout(
        `https://itunes.apple.com/search?term=${q}&country=MY&media=music&entity=song&limit=5`,
        {},
        5000
      );
      if (res.ok) {
        const data = await res.json();
        const hit = (data.results || []).find((r) => r.artworkUrl100);
        if (hit) return upgradeItunesArt(hit.artworkUrl100);
      }
    } catch (_) {}

    return currentCover || FALLBACK_COVER;
  }

  async function fetchTrendingTopPicks() {
    const results = await Promise.all(
      TRENDING_SEEDS.map(async (seed) => {
        try {
          const res = await fetchWithTimeout(
            `https://itunes.apple.com/search?term=${encodeURIComponent(seed.query)}&country=MY&media=music&entity=song&limit=3`,
            {},
            6000
          );
          if (!res.ok) return null;
          const data = await res.json();
          const track = (data.results || [])[0];
          if (!track) return null;
          return {
            title: track.trackName,
            artist: track.artistName,
            tag: seed.tag,
            query: `${track.trackName} ${track.artistName}`,
            cover: upgradeItunesArt(track.artworkUrl100)
          };
        } catch (_) {
          return null;
        }
      })
    );
    return results.filter(Boolean);
  }

  // ==========================================
  // 3. ARTIST PROFILE & DISCOGRAPHY LOOKUP
  // ==========================================
  function classifyReleaseType(collectionName, trackCount) {
    const name = (collectionName || '').trim();
    if (/\s-\sSingle$/i.test(name)) return 'Single';
    if (/\s-\sEP$/i.test(name)) return 'EP';
    if (trackCount <= 2) return 'Single';
    if (trackCount <= 6) return 'EP';
    return 'Album';
  }

  function cleanReleaseTitle(collectionName) {
    return (collectionName || '')
      .replace(/\s-\s(Single|EP)$/i, '')
      .trim();
  }

  async function fetchArtistProfile(artistName) {
    const primaryArtist = artistName
      .split(/,|&|\bfeat\.?\b|\bft\.?\b/i)[0]
      .replace(/- Topic/i, '')
      .trim();

    const q = encodeURIComponent(primaryArtist);

    // 1. Resolve exact artistId across MY & US storefronts
    const [myArtistRes, usArtistRes] = await Promise.allSettled([
      fetchWithTimeout(`https://itunes.apple.com/search?term=${q}&country=MY&entity=musicArtist&limit=5`, {}, 6000),
      fetchWithTimeout(`https://itunes.apple.com/search?term=${q}&country=US&entity=musicArtist&limit=5`, {}, 6000)
    ]);

    let artistInfo = { name: primaryArtist, genre: 'Artist', artistId: null };
    const artistCandidates = [];
    for (const r of [myArtistRes, usArtistRes]) {
      if (r.status === 'fulfilled' && r.value.ok) {
        const d = await r.value.json();
        artistCandidates.push(...(d.results || []));
      }
    }

    const exactArtist =
      artistCandidates.find((a) => a.artistName?.toLowerCase() === primaryArtist.toLowerCase()) ||
      artistCandidates[0];

    if (exactArtist) {
      artistInfo = {
        name: exactArtist.artistName || primaryArtist,
        genre: exactArtist.primaryGenreName || 'Artist',
        artistId: exactArtist.artistId || null
      };
    }

    // 2. Lookup complete discography (up to 200 releases) & top tracks by artistId
    let topSongs = [];
    let allReleases = [];

    if (artistInfo.artistId) {
      const [lookupAlbumsRes, lookupSongsRes] = await Promise.allSettled([
        fetchWithTimeout(
          `https://itunes.apple.com/lookup?id=${artistInfo.artistId}&country=MY&entity=album&limit=200`,
          {},
          7000
        ),
        fetchWithTimeout(
          `https://itunes.apple.com/lookup?id=${artistInfo.artistId}&country=MY&entity=song&limit=25`,
          {},
          7000
        )
      ]);

      if (lookupSongsRes.status === 'fulfilled' && lookupSongsRes.value.ok) {
        const sData = await lookupSongsRes.value.json();
        topSongs = (sData.results || [])
          .filter((r) => r.wrapperType === 'track' && r.trackName)
          .slice(0, 12)
          .map((s) => ({
            id: `itunes-song-${s.trackId}`,
            source: 'itunes-meta',
            title: s.trackName,
            artist: s.artistName || artistInfo.name,
            cover: upgradeItunesArt(s.artworkUrl100),
            duration: Math.round((s.trackTimeMillis || 0) / 1000)
          }));
      }

      if (lookupAlbumsRes.status === 'fulfilled' && lookupAlbumsRes.value.ok) {
        const alData = await lookupAlbumsRes.value.json();
        const rawAlbums = (alData.results || [])
          .filter((r) => r.wrapperType === 'collection' && r.collectionName)
          .sort((a, b) => new Date(b.releaseDate || 0) - new Date(a.releaseDate || 0));

        const seenCollections = new Set();
        for (const al of rawAlbums) {
          const cleanName = cleanReleaseTitle(al.collectionName);
          const type = classifyReleaseType(al.collectionName, al.trackCount || 1);
          const dedupeKey = `${cleanName.toLowerCase()}|${type}`;
          if (seenCollections.has(dedupeKey)) continue;
          seenCollections.add(dedupeKey);

          allReleases.push({
            collectionId: al.collectionId,
            title: cleanName,
            rawTitle: al.collectionName,
            artist: al.artistName || artistInfo.name,
            cover: upgradeItunesArt(al.artworkUrl100),
            trackCount: al.trackCount || 1,
            releaseDate: al.releaseDate || '',
            releaseYear: al.releaseDate ? al.releaseDate.slice(0, 4) : '',
            type
          });
        }
      }
    }

    // Fallback if artistId lookup returned empty
    if (!allReleases.length) {
      const alRes = await fetchWithTimeout(
        `https://itunes.apple.com/search?term=${q}&country=MY&entity=album&limit=50`,
        {},
        6500
      ).catch(() => null);
      if (alRes?.ok) {
        const alData = await alRes.json();
        allReleases = (alData.results || [])
          .filter((al) => al.collectionName)
          .sort((a, b) => new Date(b.releaseDate || 0) - new Date(a.releaseDate || 0))
          .map((al) => ({
            collectionId: al.collectionId,
            title: cleanReleaseTitle(al.collectionName),
            rawTitle: al.collectionName,
            artist: al.artistName || artistInfo.name,
            cover: upgradeItunesArt(al.artworkUrl100),
            trackCount: al.trackCount || 1,
            releaseDate: al.releaseDate || '',
            releaseYear: al.releaseDate ? al.releaseDate.slice(0, 4) : '',
            type: classifyReleaseType(al.collectionName, al.trackCount || 1)
          }));
      }
    }

    const albums = allReleases.filter((r) => r.type === 'Album' || r.type === 'EP');
    const singles = allReleases.filter((r) => r.type === 'Single');
    const heroCover = albums[0]?.cover || topSongs[0]?.cover || singles[0]?.cover || FALLBACK_COVER;

    return {
      ...artistInfo,
      heroCover,
      topSongs,
      albums,
      singles,
      allReleases
    };
  }

  async function fetchAlbumTracks(collectionId) {
    for (const country of ['MY', 'US']) {
      try {
        const res = await fetchWithTimeout(
          `https://itunes.apple.com/lookup?id=${encodeURIComponent(collectionId)}&country=${country}&entity=song`,
          {},
          6500
        );
        if (!res.ok) continue;
        const data = await res.json();
        const tracks = (data.results || [])
          .filter((r) => r.wrapperType === 'track' && r.trackName)
          .map((s) => ({
            id: `itunes-song-${s.trackId}`,
            source: 'itunes-meta',
            title: s.trackName,
            artist: s.artistName || 'Artist',
            cover: upgradeItunesArt(s.artworkUrl100),
            duration: Math.round((s.trackTimeMillis || 0) / 1000)
          }));
        if (tracks.length) return tracks;
      } catch (_) {}
    }
    return [];
  }

  // ==========================================
  // 4. OFFICIAL CATALOG SEARCH (UP TO 60 TRACKS)
  // ==========================================
  function scoreCatalogMatch(track, rawQuery) {
    const qNorm = normalizeText(rawQuery);
    const titleNorm = normalizeText(track.title);
    const artistNorm = normalizeText(track.artist);
    const combined = `${titleNorm} ${artistNorm}`.trim();

    if (!qNorm) return 0;
    let score = 0;

    if (titleNorm === qNorm) score += 120;
    else if (titleNorm.startsWith(qNorm)) score += 90;
    else if (titleNorm.includes(qNorm)) score += 70;

    if (artistNorm === qNorm) score += 110;
    else if (artistNorm.includes(qNorm)) score += 75;

    const tokens = qNorm.split(' ').filter((w) => w.length > 1);
    let matchedTokens = 0;
    for (const tok of tokens) {
      if (combined.includes(tok)) {
        matchedTokens++;
        score += 20;
      }
    }
    if (tokens.length > 1 && matchedTokens === tokens.length) {
      score += 50;
    }

    if (/\b(karaoke|instrumental|tribute|ringtone|8d audio|slowed|reverb|sped up)\b/i.test(track.title)) {
      score -= 100;
    }

    return score;
  }

  async function searchOfficialTracks(query) {
    const candidates = [];

    // 1. Primary server-side catalog search (Worker merges iTunes MY, iTunes US & Deezer up to 60 items)
    try {
      const workerRes = await fetchWithTimeout(
        `/api/catalog-search?q=${encodeURIComponent(query)}`,
        {},
        7500
      );
      if (workerRes.ok) {
        const data = await workerRes.json();
        if (Array.isArray(data.items) && data.items.length) {
          candidates.push(...data.items);
        }
      }
    } catch (_) {}

    // 2. Direct browser fallback if Worker returned empty
    if (!candidates.length) {
      const q = encodeURIComponent(query);
      const [myRes, usRes] = await Promise.allSettled([
        fetchWithTimeout(`https://itunes.apple.com/search?term=${q}&country=MY&media=music&entity=song&limit=50`, {}, 6500),
        fetchWithTimeout(`https://itunes.apple.com/search?term=${q}&country=US&media=music&entity=song&limit=50`, {}, 6500)
      ]);

      for (const res of [myRes, usRes]) {
        if (res.status === 'fulfilled' && res.value.ok) {
          const data = await res.value.json();
          for (const item of data.results || []) {
            if (!item.trackName || !item.artistName) continue;
            candidates.push({
              id: `itunes-song-${item.trackId}`,
              source: 'itunes-meta',
              title: item.trackName,
              artist: item.artistName,
              album: item.collectionName || '',
              cover: upgradeItunesArt(item.artworkUrl100),
              duration: Math.round((item.trackTimeMillis || 0) / 1000)
            });
          }
        }
      }
    }

    const ranked = candidates
      .map((t) => ({ track: t, score: scoreCatalogMatch(t, query) }))
      .sort((a, b) => b.score - a.score)
      .map((x) => x.track);

    const seen = new Set();
    return ranked
      .filter((t) => {
        const key = `${normalizeText(t.title)}|${normalizeText(t.artist)}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 60);
  }

  // ==========================================
  // 5. YOUTUBE SEARCH & M4A STREAM RESOLVER
  // ==========================================
  function getCachedYtSearch(query) {
    try {
      const cache = JSON.parse(localStorage.getItem(YT_SEARCH_CACHE_KEY) || '{}');
      const entry = cache[query.toLowerCase()];
      if (entry && Date.now() - entry.ts < 86400000) return entry.items;
    } catch (_) {}
    return null;
  }

  function setCachedYtSearch(query, items) {
    if (!items?.length) return;
    try {
      const cache = JSON.parse(localStorage.getItem(YT_SEARCH_CACHE_KEY) || '{}');
      cache[query.toLowerCase()] = { ts: Date.now(), items };
      const keys = Object.keys(cache);
      if (keys.length > 40) delete cache[keys[0]];
      localStorage.setItem(YT_SEARCH_CACHE_KEY, JSON.stringify(cache));
    } catch (_) {}
  }

  async function searchYoutubeTracks(query, customYtKey = '') {
    const cached = getCachedYtSearch(query);
    if (cached) return cached;

    try {
      const keyParam = customYtKey ? `&key=${encodeURIComponent(customYtKey)}` : '';
      const res = await fetchWithTimeout(
        `/api/yt-search?q=${encodeURIComponent(query)}${keyParam}`,
        {},
        7000
      );
      if (res.ok) {
        const data = await res.json();
        const items = (data.items || [])
          .filter((v) => v.id)
          .map((v) => ({
            id: v.id,
            source: 'youtube',
            title: v.title || 'YouTube Audio',
            artist: v.artist || 'YouTube',
            cover: v.cover || `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`,
            duration: Number(v.duration || 0)
          }));
        if (items.length) {
          setCachedYtSearch(query, items);
          return items;
        }
      }
    } catch (_) {}

    return [];
  }

  async function resolveBestYoutubeAudioUrl(videoId) {
    return `/api/yt-stream?id=${encodeURIComponent(videoId)}`;
  }

  // ==========================================
  // 6. UNIFIED & DUAL SEARCH ENTRYPOINTS
  // ==========================================
  async function searchDualCatalog(query, customYtKey = '') {
    const [official, youtube] = await Promise.all([
      searchOfficialTracks(query),
      searchYoutubeTracks(`${query} audio`, customYtKey)
    ]);
    return { official, youtube };
  }

  async function searchTracks(query, enginePref = 'hybrid', customYtKey = '') {
    if (enginePref === 'youtube') {
      return searchYoutubeTracks(query, customYtKey);
    }
    const { official, youtube } = await searchDualCatalog(query, customYtKey);
    return official.length ? official : youtube;
  }

  // ==========================================
  // 7. LRCLIB SYNCED LYRICS & MANUAL SEARCH
  // ==========================================
  async function fetchLyrics(title, artist, durationSec = 0) {
    const cleanTitle = title.replace(/\(.*?\)|\[.*?\]/g, '').trim();
    const cleanArtist = artist.replace(/- Topic/i, '').split(',')[0].trim();

    if (durationSec > 0) {
      try {
        const url = `https://lrclib.net/api/get?track_name=${encodeURIComponent(cleanTitle)}&artist_name=${encodeURIComponent(cleanArtist)}&duration=${Math.round(durationSec)}`;
        const res = await fetchWithTimeout(url, {}, 5000);
        if (res.ok) {
          const item = await res.json();
          if (item?.syncedLyrics) return { type: 'synced', lines: parseLRC(item.syncedLyrics) };
          if (item?.plainLyrics) return { type: 'plain', text: item.plainLyrics };
        }
      } catch (_) {}
    }

    const q = encodeURIComponent(`${cleanTitle} ${cleanArtist}`);
    const res = await fetchWithTimeout(`https://lrclib.net/api/search?q=${q}`, {}, 5000);
    if (!res.ok) throw new Error('Lyrics request failed');

    const results = await res.json();
    if (!Array.isArray(results) || results.length === 0) {
      throw new Error('No lyrics found');
    }

    let best = results.find((r) => r.syncedLyrics) || results[0];
    if (durationSec > 0) {
      const syncedMatches = results.filter((r) => r.syncedLyrics);
      if (syncedMatches.length) {
        syncedMatches.sort(
          (a, b) => Math.abs((a.duration || 0) - durationSec) - Math.abs((b.duration || 0) - durationSec)
        );
        best = syncedMatches[0];
      }
    }

    if (best.syncedLyrics) {
      return { type: 'synced', lines: parseLRC(best.syncedLyrics) };
    }
    if (best.plainLyrics) {
      return { type: 'plain', text: best.plainLyrics };
    }
    throw new Error('Empty lyrics');
  }

  async function searchLyricsCandidates(query) {
    try {
      const res = await fetchWithTimeout(`https://lrclib.net/api/search?q=${encodeURIComponent(query)}`, {}, 5000);
      if (!res.ok) return [];
      const list = await res.json();
      return (Array.isArray(list) ? list : []).slice(0, 12).map((item) => ({
        id: item.id,
        trackName: item.trackName || 'Unknown Track',
        artistName: item.artistName || 'Unknown Artist',
        duration: item.duration || 0,
        hasSynced: Boolean(item.syncedLyrics),
        syncedLyrics: item.syncedLyrics || '',
        plainLyrics: item.plainLyrics || ''
      }));
    } catch (_) {
      return [];
    }
  }

  function parseLRC(lrcText) {
    const raw = [];
    const lines = lrcText.split('\n');
    const regex = /\[(\d{2}):(\d{2})\.(\d{2,3})\](.*)/;

    for (const line of lines) {
      const match = line.match(regex);
      if (match) {
        const min = parseInt(match[1], 10);
        const sec = parseInt(match[2], 10);
        const msStr = match[3].padEnd(3, '0');
        const ms = parseInt(msStr, 10);
        const time = min * 60 + sec + ms / 1000;
        const text = match[4].trim();
        if (text) raw.push({ time, text, isInterlude: false });
      }
    }

    raw.sort((a, b) => a.time - b.time);

    const enriched = [];
    for (let i = 0; i < raw.length; i++) {
      enriched.push(raw[i]);
      if (i < raw.length - 1) {
        const gap = raw[i + 1].time - raw[i].time;
        if (gap >= 9) {
          enriched.push({
            time: raw[i].time + 2.5,
            text: '•••',
            isInterlude: true
          });
        }
      }
    }
    return enriched;
  }

  return {
    FALLBACK_COVER,
    fetchHdArtwork,
    fetchTrendingTopPicks,
    fetchArtistProfile,
    fetchAlbumTracks,
    resolveBestYoutubeAudioUrl,
    searchDualCatalog,
    searchTracks,
    fetchLyrics,
    searchLyricsCandidates,
    parseLRC
  };
})();
