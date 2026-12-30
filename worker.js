export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, {
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type'
        }
      });
    }

    if (url.pathname === '/api/catalog-search') {
      return handleCatalogSearch(request, ctx);
    }

    if (url.pathname === '/api/yt-search') {
      return handleYtSearch(request, env, ctx);
    }

    if (url.pathname === '/api/resolve-audio' || url.pathname === '/api/yt-stream') {
      return Response.json(
        { error: 'Direct audio extraction is unavailable. Use licensed audio or the embedded player.' },
        { status: 410, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    return env.ASSETS.fetch(request);
  }
};

const SAFARI_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1';

async function handleCatalogSearch(request, ctx) {
  const url = new URL(request.url);
  const query = (url.searchParams.get('q') || '').trim();
  const corsHeaders = {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*'
  };

  if (!query) {
    return Response.json({ items: [] }, { headers: corsHeaders });
  }

  const cache = caches.default;
  const cacheUrl = new URL(url);
  cacheUrl.searchParams.set('_cache', 'official-audio-v2');
  const cacheKey = new Request(cacheUrl.toString(), { method: 'GET' });
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const endpoints = [
    `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&country=MY&media=music&entity=song&limit=20`,
    `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&country=US&media=music&entity=song&limit=15`,
    `https://api.deezer.com/search?q=${encodeURIComponent(query)}&limit=20`
  ];
  const responses = await Promise.all(
    endpoints.map((endpoint) =>
      fetch(endpoint, { headers: { 'User-Agent': SAFARI_UA } })
        .then((response) => response.ok ? response.json() : null)
        .catch(() => null)
    )
  );
  const [itunesMy, itunesUs, deezer] = responses;
  const seen = new Set();
  const items = [];

  for (const item of [...(itunesMy?.results || []), ...(itunesUs?.results || [])]) {
    if (!item.trackName || !item.artistName) continue;
    const key = `${item.trackName.toLowerCase().trim()}::${item.artistName.toLowerCase().trim()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({
      id: `itunes-song-${item.trackId}`,
      title: item.trackName,
      artist: item.artistName,
      album: item.collectionName || '',
      cover: upgradeArtwork(item.artworkUrl100),
      duration: Math.round((item.trackTimeMillis || 0) / 1000),
      provider: 'Apple Music',
      previewUrl: item.previewUrl || '',
      providerUrl: item.trackViewUrl || '',
      source: 'itunes-meta'
    });
  }

  for (const track of deezer?.data || []) {
    if (!track.title || !track.artist?.name) continue;
    const key = `${track.title.toLowerCase().trim()}::${track.artist.name.toLowerCase().trim()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({
      id: `deezer-${track.id}`,
      title: track.title,
      artist: track.artist.name,
      album: track.album?.title || '',
      cover: track.album?.cover_xl || track.album?.cover_big || track.album?.cover_medium || '',
      duration: Number(track.duration || 0),
      provider: 'Deezer',
      previewUrl: track.preview || '',
      providerUrl: track.link || '',
      source: 'itunes-meta'
    });
  }

  const response = Response.json(
    { items },
    {
      headers: {
        ...corsHeaders,
        'Cache-Control': items.length ? 'public, max-age=3600, s-maxage=43200' : 'no-store'
      }
    }
  );
  if (items.length && ctx?.waitUntil) ctx.waitUntil(cache.put(cacheKey, response.clone()));
  return response;
}

async function handleYtSearch(request, env, ctx) {
  const url = new URL(request.url);
  const query = (url.searchParams.get('q') || '').trim();
  const customKey = (url.searchParams.get('key') || env.YOUTUBE_API_KEY || '').trim();
  const corsHeaders = {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*'
  };

  if (!query) return Response.json({ items: [] }, { headers: corsHeaders });

  const cacheUrl = new URL(request.url);
  cacheUrl.searchParams.delete('key');
  const cacheKey = new Request(cacheUrl.toString(), { method: 'GET' });
  const cache = caches.default;
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  let items = [];
  if (customKey) {
    try {
      const apiUrl = new URL('https://www.googleapis.com/youtube/v3/search');
      apiUrl.search = new URLSearchParams({
        part: 'snippet',
        type: 'video',
        videoEmbeddable: 'true',
        maxResults: '12',
        q: query,
        key: customKey
      });
      const response = await fetch(apiUrl);
      if (response.ok) {
        const data = await response.json();
        items = (data.items || [])
          .filter((video) => video.id?.videoId)
          .map((video) => ({
            id: video.id.videoId,
            title: decodeEntities(video.snippet?.title || 'YouTube Audio'),
            artist: decodeEntities(video.snippet?.channelTitle || 'YouTube'),
            cover: video.snippet?.thumbnails?.high?.url ||
              video.snippet?.thumbnails?.medium?.url ||
              `https://i.ytimg.com/vi/${video.id.videoId}/hqdefault.jpg`,
            duration: 0
          }));
      }
    } catch (_) {}
  }

  if (!items.length) {
    try {
      const response = await fetch(
        `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&hl=en&gl=US`,
        {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            'Accept-Language': 'en-US,en;q=0.9'
          }
        }
      );
      if (response.ok) {
        const html = await response.text();
        const match = html.match(/var ytInitialData\s*=\s*(\{.+?\});\s*<\/script>/s);
        if (match?.[1]) items = extractVideosFromInitialData(JSON.parse(match[1])).slice(0, 12);
      }
    } catch (_) {}
  }

  const response = Response.json(
    { items },
    {
      headers: {
        ...corsHeaders,
        'Cache-Control': items.length ? 'public, max-age=3600, s-maxage=43200' : 'no-store'
      }
    }
  );
  if (items.length && ctx?.waitUntil) ctx.waitUntil(cache.put(cacheKey, response.clone()));
  return response;
}

function extractVideosFromInitialData(data) {
  const results = [];
  const sections =
    data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];

  for (const section of sections) {
    for (const entry of section?.itemSectionRenderer?.contents || []) {
      const video = entry?.videoRenderer;
      if (!video?.videoId) continue;
      const title =
        video.title?.runs?.map((run) => run.text).join('') ||
        video.title?.simpleText ||
        'YouTube Audio';
      const artist =
        video.ownerText?.runs?.[0]?.text ||
        video.longBylineText?.runs?.[0]?.text ||
        'YouTube';
      const length = video.lengthText?.simpleText || '';
      const thumbnails = video.thumbnail?.thumbnails || [];
      const cover = thumbnails[thumbnails.length - 1]?.url ||
        `https://i.ytimg.com/vi/${video.videoId}/hqdefault.jpg`;

      results.push({
        id: video.videoId,
        title,
        artist,
        cover: cover.startsWith('//') ? `https:${cover}` : cover,
        duration: parseDurationText(length)
      });
    }
  }
  return results;
}

function parseDurationText(value) {
  if (!value) return 0;
  const parts = value.split(':').map((part) => parseInt(part, 10));
  if (parts.some(Number.isNaN)) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return 0;
}

function decodeEntities(value) {
  return String(value || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function upgradeArtwork(url) {
  return (url || '').replace(/^http:\/\//i, 'https://').replace(/\/\d+x\d+bb\./, '/1200x1200bb.');
}
