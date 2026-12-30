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

    if (url.pathname === '/api/yt-search') {
      return handleYtSearch(request, env, ctx);
    }

    if (url.pathname === '/api/pencari-search') {
      return handlePencariSearch(request);
    }

    if (url.pathname === '/api/pencari-stream') {
      return handlePencariStream(request);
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
const PENCARI_ADDON_BASE =
  'https://stream.pencarimovie.com/66ff097863dedb7ccd8401d5ffe616f3/music';

async function fetchPencariJson(path) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6500);
  try {
    const response = await fetch(`${PENCARI_ADDON_BASE}${path}`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' }
    });
    if (!response.ok) return null;
    return await response.json();
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function handlePencariSearch(request) {
  const query = (new URL(request.url).searchParams.get('q') || '').trim();
  if (!query) return Response.json({ items: [] });

  const data = await fetchPencariJson(
    `/catalog/movie/pm_music_search/search=${encodeURIComponent(query)}.json`
  );
  const resultItems = Array.isArray(data?.metas) ? data.metas : Array.isArray(data?.items) ? data.items : [];
  const items = resultItems
    .filter((item) => /^pm_[a-z0-9._-]+$/i.test(item.id || '') && (item.name || item.title))
    .slice(0, 30)
    .map((item) => ({
      id: item.id,
      name: item.name || item.title,
      artist: item.artist || item.creator || '',
      description: item.description || '',
      poster: item.poster || '',
      background: item.background || '',
      duration: item.duration || item.runtime || 0
    }));

  return Response.json({ items }, {
    status: data ? 200 : 502,
    headers: { 'Cache-Control': 'no-store' }
  });
}

async function handlePencariStream(request) {
  const id = (new URL(request.url).searchParams.get('id') || '').trim();
  if (!/^pm_[a-z0-9._-]+$/i.test(id)) {
    return Response.json({ urls: [] }, { status: 400 });
  }

  const data = await fetchPencariJson(`/stream/movie/${encodeURIComponent(id)}.json`);
  const streams = Array.isArray(data?.streams) ? data.streams : [];
  const urls = streams
    .map((stream) => stream.url)
    .filter((value) => {
      try {
        return new URL(value).protocol === 'https:';
      } catch (_) {
        return false;
      }
    });

  return Response.json({ urls }, {
    status: data ? 200 : 502,
    headers: { 'Cache-Control': 'no-store' }
  });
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
  cacheUrl.searchParams.set('v', '2');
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
        maxResults: '30',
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
        if (match?.[1]) items = extractVideosFromInitialData(JSON.parse(match[1])).slice(0, 30);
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
