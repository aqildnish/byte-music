window.ByteAPI = (() => {
  const SAAVN_ENDPOINTS = [
    'https://saavn.sumit.co',
    'https://jiosaavn-api-privatecvc2.vercel.app'
  ];

  const PIPED_SEARCH_NODES = [
    'https://pipedapi.kavin.rocks',
    'https://api.piped.private.coffee',
    'https://pipedapi.adminforge.de',
    'https://pipedapi.drgns.space'
  ];

  const FALLBACK_COVER = 'https://cdn-icons-png.flaticon.com/512/3844/3844724.png';

  function decodeHtml(str) {
    if (!str) return '';
    const txt = document.createElement('textarea');
    txt.innerHTML = str;
    return txt.value;
  }

  function upgradeRawCover(url) {
    if (!url) return FALLBACK_COVER;
    if (url.includes('saavncdn.com') || url.includes('jiosaavn.com')) {
      return url.replace(/\d+x\d+/g, '500x500');
    }
    const ytMatch = url.match(/\/vi\/([a-zA-Z0-9_-]{11})\//);
    if (ytMatch) {
      return `https://i.ytimg.com/vi/${ytMatch[1]}/hqdefault.jpg`;
    }
    return url;
  }

  function verifyHdImage(url) {
    return new Promise((resolve) => {
      if (!url) return resolve(null);
      const img = new Image();
      const timer = setTimeout(() => resolve(null), 4000);
      img.onload = () => {
        clearTimeout(timer);
        resolve(img.naturalWidth >= 400 ? url : null);
      };
      img.onerror = () => {
        clearTimeout(timer);
        resolve(null);
      };
      img.src = url;
    });
  }

  function buildCleanQuery(title, artist) {
    let cleanTitle = (title || '')
      .replace(/\(.*?\)|\[.*?\]|【.*?】/g, '')
      .replace(/\b(official\s*(music\s*)?video|official\s*audio|lyric(s)?\s*video|visualizer|mv|hd|4k|hq|full\s*song)\b/gi, '')
      .replace(/\b(feat\.?|ft\.?)\s+.*/gi, '')
      .trim();

    let cleanArtist = (artist || '')
      .split(',')[0]
      .replace(/VEVO$/i, '')
      .replace(/\s*-\s*Topic$/i, '')
      .trim();

    if (cleanTitle.includes(' - ')) {
      const parts = cleanTitle.split(' - ').map(s => s.trim()).filter(Boolean);
      if (parts.length >= 2) {
        cleanArtist = parts[0];
        cleanTitle = parts[1];
      }
    }

    return { cleanTitle, cleanArtist };
  }

  function jsonpRequest(url, timeoutMs = 4500) {
    return new Promise((resolve) => {
      const cbName = `bm_jsonp_${Date.now()}_${Math.floor(Math.random() * 100000)}`;
      const script = document.createElement('script');
      const cleanup = () => {
        delete window[cbName];
        if (script.parentNode) script.parentNode.removeChild(script);
      };
      const timer = setTimeout(() => { cleanup(); resolve(null); }, timeoutMs);

      window[cbName] = (res) => {
        clearTimeout(timer);
        cleanup();
        resolve(res);
      };

      script.onerror = () => { clearTimeout(timer); cleanup(); resolve(null); };
      const sep = url.includes('?') ? '&' : '?';
      script.src = `${url}${sep}output=jsonp&callback=${cbName}`;
      document.body.appendChild(script);
    });
  }

  async function fetchDeezerHdCover(query) {
    const res = await jsonpRequest(`https://api.deezer.com/search?q=${encodeURIComponent(query)}&limit=3`, 4000);
    const hit = (res?.data || []).find(item => item?.album?.cover_xl);
    return hit ? hit.album.cover_xl : null;
  }

  async function fetchHdArtwork(title, artist, currentCover) {
    const { cleanTitle, cleanArtist } = buildCleanQuery(title, artist);
    const fullTerm = `${cleanTitle} ${cleanArtist}`.trim();

    for (const term of [fullTerm, cleanTitle]) {
      if (!term) continue;
      try {
        const res = await fetchJsonTimeout(
          `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&media=music&entity=song&limit=3`,
          4000
        );
        const hit = (res?.results || []).find(r => r.artworkUrl100);
        if (hit?.artworkUrl100) {
          const hdUrl = hit.artworkUrl100.replace(/\d+x\d+bb/, '1200x1200bb');
          const valid = await verifyHdImage(hdUrl);
          if (valid) return valid;
        }
      } catch (_) {}
    }

    const dzUrl = await fetchDeezerHdCover(fullTerm || cleanTitle);
    if (dzUrl) {
      const validDz = await verifyHdImage(dzUrl);
      if (validDz) return validDz;
    }

    const ytMatch = (currentCover || '').match(/\/vi\/([a-zA-Z0-9_-]{11})\//);
    if (ytMatch) {
      const maxRes = `https://i.ytimg.com/vi/${ytMatch[1]}/maxresdefault.jpg`;
      const validYt = await verifyHdImage(maxRes);
      if (validYt) return validYt;
    }

    return upgradeRawCover(currentCover);
  }

  // Live Trending Top Picks (Syncs dynamically with real-time global & regional hits)
  async function fetchTrendingTopPicks() {
    const picks = [];

    // 1. Live Global Top Charts via Deezer Chart JSONP (1000x1000 HD covers)
    const chart = await jsonpRequest('https://api.deezer.com/chart/0/tracks?limit=8', 4500);
    const chartTracks = chart?.data || [];
    chartTracks.slice(0, 4).forEach((item, idx) => {
      if (item?.title && item?.artist?.name) {
        picks.push({
          tag: idx === 0 ? '#1 TRENDING NOW' : `TOP CHART #${idx + 1}`,
          title: item.title,
          artist: item.artist.name,
          cover: item.album?.cover_xl || item.album?.cover_big || FALLBACK_COVER,
          query: `${item.title} ${item.artist.name}`
        });
      }
    });

    // 2. Curated Regional / Niche Moods with Fresh iTunes HD Covers
    const niches = [
      { tag: 'MALAY VIRAL', term: 'Insomniacks Sempurna' },
      { tag: 'K-POP SPOTLIGHT', term: 'aespa Whiplash' }
    ];
    for (const n of niches) {
      try {
        const res = await fetchJsonTimeout(
          `https://itunes.apple.com/search?term=${encodeURIComponent(n.term)}&media=music&entity=song&limit=1`,
          3500
        );
        const hit = res?.results?.[0];
        if (hit) {
          picks.push({
            tag: n.tag,
            title: hit.trackName,
            artist: hit.artistName,
            cover: hit.artworkUrl100.replace(/\d+x\d+bb/, '1000x1000bb'),
            query: `${hit.trackName} ${hit.artistName}`
          });
        }
      } catch (_) {}
    }

    return picks;
  }

  async function fetchJsonTimeout(url, ms = 5000) {
    const controller = new AbortController();
    const id = setTimeout(() => controller.abort(), ms);
    try {
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } finally {
      clearTimeout(id);
    }
  }

  async function searchSaavn(query) {
    for (const base of SAAVN_ENDPOINTS) {
      try {
        const json = await fetchJsonTimeout(`${base}/api/search/songs?query=${encodeURIComponent(query)}&limit=18`, 5500);
        const list = json?.data?.results || json?.results || [];
        const normalized = list.map(item => {
          const imgs = item.image || [];
          const bestImg = imgs.find(i => i.quality === '500x500') || imgs[imgs.length - 1];
          const rawCover = typeof bestImg === 'string' ? bestImg : (bestImg?.url || bestImg?.link);

          const dls = item.downloadUrl || [];
          const bestDl = dls.find(d => d.quality === '320kbps')
            || dls.find(d => d.quality === '160kbps')
            || dls[dls.length - 1];

          const artistNames = item.artists?.primary?.map(a => a.name).join(', ')
            || item.primaryArtists
            || 'Unknown Artist';

          return {
            id: `saavn_${item.id}`,
            source: 'saavn',
            title: decodeHtml(item.name || item.title),
            artist: decodeHtml(artistNames),
            cover: upgradeRawCover(rawCover),
            streamUrl: bestDl?.url || bestDl?.link || null,
            duration: Number(item.duration) || 0,
            isLocal: false
          };
        }).filter(t => t.streamUrl && t.title);

        if (normalized.length) return normalized;
      } catch (_) {}
    }
    return [];
  }

  async function searchYouTubeCatalog(query) {
    for (const base of PIPED_SEARCH_NODES) {
      try {
        const data = await fetchJsonTimeout(`${base}/search?q=${encodeURIComponent(query)}&filter=music_songs`, 4500);
        const items = (data?.items || []).filter(i => i.url && i.title).map(item => {
          const vid = item.url.replace('/watch?v=', '');
          return {
            id: vid,
            source: 'youtube',
            title: item.title,
            artist: (item.uploaderName || 'Unknown Artist').replace(' - Topic', ''),
            cover: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
            streamUrl: null,
            duration: item.duration || 0,
            isLocal: false
          };
        });
        if (items.length) return items;
      } catch (_) {}
    }
    return [];
  }

  async function searchTracks(query, enginePref = 'hybrid') {
    if (enginePref === 'youtube') {
      return await searchYouTubeCatalog(query);
    }
    let tracks = await searchSaavn(query);
    if (tracks.length < 4) {
      const ytTracks = await searchYouTubeCatalog(query);
      tracks = [...tracks, ...ytTracks];
    }
    return tracks;
  }

  function parseLRC(lrcText) {
    const lines = lrcText.split('\n');
    const result = [];
    const regex = /\[(\d{2}):(\d{2})\.(\d{2,3})\](.*)/;
    for (const line of lines) {
      const match = line.match(regex);
      if (match) {
        const min = parseInt(match[1], 10);
        const sec = parseInt(match[2], 10);
        const ms = parseInt(match[3].padEnd(3, '0'), 10);
        const text = match[4].trim();
        result.push({ time: min * 60 + sec + ms / 1000, text, isInterlude: !text });
      }
    }
    return result;
  }

  // 2-Stage Synced Lyrics Lookup (Exact Match -> Duration-Scored Fuzzy Search)
  async function fetchLyrics(title, artist, durationSec = 0) {
    const { cleanTitle, cleanArtist } = buildCleanQuery(title, artist);

    // Stage 1: Exact Endpoint
    try {
      const durParam = durationSec > 0 ? `&duration=${Math.round(durationSec)}` : '';
      const exactUrl = `https://lrclib.net/api/get?track_name=${encodeURIComponent(cleanTitle)}&artist_name=${encodeURIComponent(cleanArtist)}${durParam}`;
      const exact = await fetchJsonTimeout(exactUrl, 4000);
      if (exact?.syncedLyrics) {
        return { type: 'synced', lines: parseLRC(exact.syncedLyrics), label: `${exact.trackName} — ${exact.artistName}` };
      }
    } catch (_) {}

    // Stage 2: Fuzzy Search Scored by Duration Proximity
    const searchUrl = `https://lrclib.net/api/search?q=${encodeURIComponent(`${cleanTitle} ${cleanArtist}`.trim())}`;
    const candidates = await fetchJsonTimeout(searchUrl, 5000);
    if (Array.isArray(candidates) && candidates.length) {
      const syncedList = candidates.filter(c => c.syncedLyrics);
      if (syncedList.length) {
        syncedList.sort((a, b) => {
          const diffA = durationSec > 0 && a.duration ? Math.abs(a.duration - durationSec) : 10;
          const diffB = durationSec > 0 && b.duration ? Math.abs(b.duration - durationSec) : 10;
          return diffA - diffB;
        });
        const best = syncedList[0];
        return { type: 'synced', lines: parseLRC(best.syncedLyrics), label: `${best.trackName} — ${best.artistName}` };
      }
      const plainHit = candidates.find(c => c.plainLyrics);
      if (plainHit) {
        return { type: 'plain', text: plainHit.plainLyrics };
      }
    }

    throw new Error('No lyrics');
  }

  async function searchLyricsCandidates(query) {
    const list = await fetchJsonTimeout(`https://lrclib.net/api/search?q=${encodeURIComponent(query)}`, 5000);
    return (Array.isArray(list) ? list : []).slice(0, 12).map(item => ({
      id: item.id,
      trackName: item.trackName,
      artistName: item.artistName,
      duration: item.duration || 0,
      hasSynced: Boolean(item.syncedLyrics),
      syncedLyrics: item.syncedLyrics || null,
      plainLyrics: item.plainLyrics || null
    }));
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
