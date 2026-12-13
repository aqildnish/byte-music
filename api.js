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

  // Upgrade raw Saavn or YouTube URLs immediately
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

  // Verify an image URL loads and is genuinely high-resolution (>= 400px wide)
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

  // Clean YouTube noise ("Official Video", "VEVO", duplicate artist names)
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

    // If YouTube title is "Artist - Song Title", avoid duplicating artist name
    if (cleanTitle.includes(' - ')) {
      const parts = cleanTitle.split(' - ').map(s => s.trim()).filter(Boolean);
      if (parts.length >= 2) {
        cleanArtist = parts[0];
        cleanTitle = parts[1];
      }
    }

    return { cleanTitle, cleanArtist };
  }

  // CORS-free JSONP lookup on Deezer for crisp 1000x1000 square cover_xl
  function fetchDeezerHdCover(query) {
    return new Promise((resolve) => {
      const cbName = `dz_cb_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
      const script = document.createElement('script');
      const cleanup = () => {
        delete window[cbName];
        if (script.parentNode) script.parentNode.removeChild(script);
      };
      const timer = setTimeout(() => { cleanup(); resolve(null); }, 4000);

      window[cbName] = (res) => {
        clearTimeout(timer);
        cleanup();
        const hit = (res?.data || []).find(item => item?.album?.cover_xl);
        resolve(hit ? hit.album.cover_xl : null);
      };

      script.onerror = () => { clearTimeout(timer); cleanup(); resolve(null); };
      script.src = `https://api.deezer.com/search?q=${encodeURIComponent(query)}&limit=3&output=jsonp&callback=${cbName}`;
      document.body.appendChild(script);
    });
  }

  // Multi-source 1200x1200 / 1000x1000 HD Cover Resolver
  async function fetchHdArtwork(title, artist, currentCover) {
    const { cleanTitle, cleanArtist } = buildCleanQuery(title, artist);
    const fullTerm = `${cleanTitle} ${cleanArtist}`.trim();

    // 1. iTunes Search API -> 1200x1200 square HD artwork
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

    // 2. Deezer Catalog -> 1000x1000 square cover_xl
    const dzUrl = await fetchDeezerHdCover(fullTerm || cleanTitle);
    if (dzUrl) {
      const validDz = await verifyHdImage(dzUrl);
      if (validDz) return validDz;
    }

    // 3. Direct YouTube 1280x720 maxresdefault if video ID is present
    const ytMatch = (currentCover || '').match(/\/vi\/([a-zA-Z0-9_-]{11})\//);
    if (ytMatch) {
      const maxRes = `https://i.ytimg.com/vi/${ytMatch[1]}/maxresdefault.jpg`;
      const validYt = await verifyHdImage(maxRes);
      if (validYt) return validYt;
    }

    return upgradeRawCover(currentCover);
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
        result.push({ time: min * 60 + sec + ms / 1000, text: text || '•••' });
      }
    }
    return result;
  }

  async function fetchLyrics(title, artist) {
    const { cleanTitle, cleanArtist } = buildCleanQuery(title, artist);
    const url = `https://lrclib.net/api/get?track_name=${encodeURIComponent(cleanTitle)}&artist_name=${encodeURIComponent(cleanArtist)}`;
    const data = await fetchJsonTimeout(url, 5000);
    if (data.syncedLyrics) {
      return { type: 'synced', lines: parseLRC(data.syncedLyrics) };
    }
    if (data.plainLyrics) {
      return { type: 'plain', text: data.plainLyrics };
    }
    throw new Error('No lyrics');
  }

  return {
    FALLBACK_COVER,
    fetchHdArtwork,
    searchTracks,
    fetchLyrics
  };
})();
