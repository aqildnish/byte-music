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

  // Immediately upgrade low-res thumbnails to 500px / HQ
  function upgradeRawCover(url) {
    if (!url) return FALLBACK_COVER;
    if (url.includes('saavncdn.com') || url.includes('jiosaavn.com')) {
      return url.replace(/-\d+x\d+\./, '-500x500.').replace(/_\d+x\d+\./, '_500x500.');
    }
    if (url.includes('ytimg.com')) {
      return url.replace('/default.jpg', '/hqdefault.jpg').replace('/mqdefault.jpg', '/hqdefault.jpg');
    }
    return url;
  }

  // Fetch true 1000x1000 Apple Music square cover via iTunes Search API
  async function fetchHdArtwork(title, artist, currentCover) {
    try {
      const cleanTitle = title.replace(/\(.*?\)|\[.*?\]|feat\..*|ft\..*/gi, '').trim();
      const primaryArtist = artist.split(',')[0].trim();
      const term = `${cleanTitle} ${primaryArtist}`.trim();
      const res = await fetchJsonTimeout(
        `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&media=music&entity=song&limit=3`,
        4500
      );
      const hit = (res?.results || []).find(r => r.artworkUrl100);
      if (hit?.artworkUrl100) {
        return hit.artworkUrl100.replace(/\d+x\d+bb/, '1000x1000bb');
      }
    } catch (_) {}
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
        const items = (data?.items || []).filter(i => i.url && i.title).map(item => ({
          id: item.url.replace('/watch?v=', ''),
          source: 'youtube',
          title: item.title,
          artist: (item.uploaderName || 'Unknown Artist').replace(' - Topic', ''),
          cover: upgradeRawCover(item.thumbnail),
          streamUrl: null,
          duration: item.duration || 0,
          isLocal: false
        }));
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
    const cleanTitle = title.replace(/\(.*?\)|\[.*?\]/g, '').trim();
    const primaryArtist = artist.split(',')[0].trim();
    const url = `https://lrclib.net/api/get?track_name=${encodeURIComponent(cleanTitle)}&artist_name=${encodeURIComponent(primaryArtist)}`;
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
