export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === '/api/yt-search') {
      return handleYtSearch(request, env, ctx);
    }

    if (url.pathname === '/api/yt-audio') {
      return handleYtAudio(request, ctx);
    }

    return env.ASSETS.fetch(request);
  }
};

// ==========================================
// 1. YOUTUBE AUDIO STREAM RESOLVER (M4A / AAC for iOS Lock-Screen)
// ==========================================
async function handleYtAudio(request, ctx) {
  const url = new URL(request.url);
  const videoId = (url.searchParams.get('id') || '').trim();

  const corsHeaders = {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*'
  };

  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
    return new Response(JSON.stringify({ streamUrl: '' }), { status: 400, headers: corsHeaders });
  }

  const cacheKey = new Request(url.toString(), { method: 'GET' });
  const cache = caches.default;
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  let streamUrl = '';

  // Source A: Piped Proxied M4A Streams (IP-independent & Range-request friendly)
  const pipedHosts = [
    'https://pipedapi.kavin.rocks',
    'https://pipedapi.tokhmi.xyz',
    'https://pipedapi.moomoo.me',
    'https://api.piped.private.coffee'
  ];

  for (const host of pipedHosts) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      const res = await fetch(`${host}/streams/${videoId}`, { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) continue;

      const data = await res.json();
      const m4aStreams = (data.audioStreams || [])
        .filter((s) => s.url && (s.mimeType?.includes('audio/mp4') || s.format === 'M4A'))
        .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));

      if (m4aStreams[0]?.url) {
        streamUrl = m4aStreams[0].url;
        break;
      }
    } catch (_) {}
  }

  // Source B: Invidious M4A Adaptive Formats
  if (!streamUrl) {
    const invidiousHosts = [
      'https://inv.nadeko.net',
      'https://invidious.nerdvpn.de',
      'https://iv.datura.network'
    ];

    for (const host of invidiousHosts) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 4500);
        const res = await fetch(`${host}/api/v1/videos/${videoId}`, { signal: controller.signal });
        clearTimeout(timer);
        if (!res.ok) continue;

        const data = await res.json();
        const m4aFormats = (data.adaptiveFormats || [])
          .filter((f) => f.url && f.type?.includes('audio/mp4'))
          .sort((a, b) => Number(b.bitrate || 0) - Number(a.bitrate || 0));

        if (m4aFormats[0]?.url) {
          streamUrl = m4aFormats[0].url;
          break;
        }
      } catch (_) {}
    }
  }

  // Source C: YouTube InnerTube iOS Client M4A (itag 140)
  if (!streamUrl) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      const res = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'com.google.ios.youtube/19.29.1 (iPhone16,2; U; CPU iOS 17_5_1 like Mac OS X)'
        },
        body: JSON.stringify({
          context: {
            client: {
              clientName: 'IOS',
              clientVersion: '19.29.1',
              deviceMake: 'Apple',
              deviceModel: 'iPhone16,2',
              hl: 'en',
              gl: 'US'
            }
          },
          videoId
        })
      });
      clearTimeout(timer);

      if (res.ok) {
        const data = await res.json();
        const formats = data?.streamingData?.adaptiveFormats || [];
        const m4a = formats
          .filter((f) => f.url && f.mimeType?.includes('audio/mp4'))
          .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));

        if (m4a[0]?.url) {
          streamUrl = m4a[0].url;
        }
      }
    } catch (_) {}
  }

  const response = new Response(JSON.stringify({ streamUrl }), {
    status: 200,
    headers: {
      ...corsHeaders,
      'Cache-Control': streamUrl ? 'public, max-age=1800, s-maxage=3600' : 'no-store'
    }
  });

  if (streamUrl && ctx?.waitUntil) {
    ctx.waitUntil(cache.put(cacheKey, response.clone()));
  }

  return response;
}

// ==========================================
// 2. YOUTUBE SEARCH ENDPOINT
// ==========================================
async function handleYtSearch(request, env, ctx) {
  const url = new URL(request.url);
  const query = (url.searchParams.get('q') || '').trim();
  const customKey = (url.searchParams.get('key') || env.YOUTUBE_API_KEY || '').trim();

  const corsHeaders = {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*'
  };

  if (!query) {
    return new Response(JSON.stringify({ items: [] }), { status: 200, headers: corsHeaders });
  }

  const cacheUrl = new URL(request.url);
  cacheUrl.searchParams.delete('key');
  const cacheKey = new Request(cacheUrl.toString(), { method: 'GET' });
  const cache = caches.default;
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  let items = [];

  if (customKey) {
    try {
      const apiRes = await fetch(
        `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&maxResults=12&q=${encodeURIComponent(query)}&key=${encodeURIComponent(customKey)}`
      );
      if (apiRes.ok) {
        const data = await apiRes.json();
        items = (data.items || [])
          .filter((v) => v.id?.videoId)
          .map((v) => ({
            id: v.id.videoId,
            title: decodeEntities(v.snippet?.title || 'YouTube Audio'),
            artist: decodeEntities(v.snippet?.channelTitle || 'YouTube'),
            cover:
              v.snippet?.thumbnails?.high?.url ||
              v.snippet?.thumbnails?.medium?.url ||
              `https://i.ytimg.com/vi/${v.id.videoId}/hqdefault.jpg`,
            duration: 0
          }));
      }
    } catch (_) {}
  }

  if (!items.length) {
    try {
      const ytRes = await fetch(
        `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&hl=en&gl=US`,
        {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            'Accept-Language': 'en-US,en;q=0.9'
          }
        }
      );

      if (ytRes.ok) {
        const html = await ytRes.text();
        const match = html.match(/var ytInitialData\s*=\s*(\{.+?\});\s*<\/script>/s);
        if (match && match[1]) {
          const initialData = JSON.parse(match[1]);
          items = extractVideosFromInitialData(initialData).slice(0, 12);
        }
      }
    } catch (_) {}
  }

  const response = new Response(JSON.stringify({ items }), {
    status: 200,
    headers: {
      ...corsHeaders,
      'Cache-Control': items.length ? 'public, max-age=3600, s-maxage=43200' : 'no-store'
    }
  });

  if (items.length && ctx?.waitUntil) {
    ctx.waitUntil(cache.put(cacheKey, response.clone()));
  }

  return response;
}

function extractVideosFromInitialData(data) {
  const results = [];
  const sections =
    data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];

  for (const section of sections) {
    const sectionItems = section?.itemSectionRenderer?.contents || [];
    for (const entry of sectionItems) {
      const v = entry?.videoRenderer;
      if (!v || !v.videoId) continue;

      const title =
        v.title?.runs?.map((r) => r.text).join('') ||
        v.title?.simpleText ||
        'YouTube Audio';
      const artist =
        v.ownerText?.runs?.[0]?.text ||
        v.longBylineText?.runs?.[0]?.text ||
        'YouTube';
      const lengthStr = v.lengthText?.simpleText || '';
      const thumbs = v.thumbnail?.thumbnails || [];
      const cover = thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`;

      results.push({
        id: v.videoId,
        title,
        artist,
        cover: cover.startsWith('//') ? `https:${cover}` : cover,
        duration: parseDurationText(lengthStr)
      });
    }
  }
  return results;
}

function parseDurationText(str) {
  if (!str) return 0;
  const parts = str.split(':').map((n) => parseInt(n, 10));
  if (parts.some(isNaN)) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return 0;
}

function decodeEntities(str) {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}
