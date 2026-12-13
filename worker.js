export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === '/api/yt-search') {
      return handleYtSearch(request, env, ctx);
    }

    if (url.pathname === '/api/yt-stream') {
      return handleYtStream(request, ctx);
    }

    return env.ASSETS.fetch(request);
  }
};

// ==========================================
// 1. SAME-ORIGIN YOUTUBE M4A STREAM PROXY (Solves IP Lock & iOS Lock-Screen)
// ==========================================
async function handleYtStream(request, ctx) {
  const url = new URL(request.url);
  const videoId = (url.searchParams.get('id') || '').trim();

  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
    return new Response('Invalid video ID', { status: 400 });
  }

  let streamInfo = await resolveDirectM4aUrl(videoId, ctx, false);
  if (!streamInfo?.url) {
    return new Response(JSON.stringify({ error: 'Stream unavailable' }), {
      status: 502,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
    });
  }

  const rangeHeader = request.headers.get('Range') || 'bytes=0-';

  let upstream = await fetchUpstreamAudio(streamInfo.url, rangeHeader);

  // If cached URL expired (403/410), purge cache and resolve a fresh stream once
  if (upstream.status === 403 || upstream.status === 410) {
    streamInfo = await resolveDirectM4aUrl(videoId, ctx, true);
    if (streamInfo?.url) {
      upstream = await fetchUpstreamAudio(streamInfo.url, rangeHeader);
    }
  }

  if (!upstream.ok && upstream.status !== 206) {
    return new Response(JSON.stringify({ error: `Upstream ${upstream.status}` }), {
      status: 502,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
    });
  }

  const headers = new Headers();
  headers.set('Content-Type', upstream.headers.get('Content-Type') || 'audio/mp4');
  headers.set('Accept-Ranges', 'bytes');
  headers.set('Cache-Control', 'no-store');
  headers.set('Access-Control-Allow-Origin', '*');

  const contentLength = upstream.headers.get('Content-Length');
  const contentRange = upstream.headers.get('Content-Range');
  if (contentLength) headers.set('Content-Length', contentLength);
  if (contentRange) headers.set('Content-Range', contentRange);

  return new Response(upstream.body, {
    status: upstream.status,
    headers
  });
}

function fetchUpstreamAudio(targetUrl, rangeHeader) {
  return fetch(targetUrl, {
    headers: {
      Range: rangeHeader,
      'User-Agent': 'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L) gzip'
    }
  });
}

async function resolveDirectM4aUrl(videoId, ctx, forceRefresh = false) {
  const cacheKey = new Request(`https://bytemusic-stream-cache.internal/v1/${videoId}`, {
    method: 'GET'
  });
  const cache = caches.default;

  if (!forceRefresh) {
    const cached = await cache.match(cacheKey);
    if (cached) {
      try {
        const data = await cached.json();
        if (data?.url) return data;
      } catch (_) {}
    }
  }

  // Race fast InnerTube clients in parallel (~1s resolution)
  let resolved = null;
  try {
    resolved = await Promise.any([
      fetchInnerTubeM4a(videoId, 'ANDROID_VR'),
      fetchInnerTubeM4a(videoId, 'IOS')
    ]);
  } catch (_) {}

  // Fast backup race across Piped mirrors if InnerTube is blocked on this edge node
  if (!resolved?.url) {
    const pipedHosts = [
      'https://pipedapi.kavin.rocks',
      'https://api.piped.private.coffee',
      'https://pipedapi.tokhmi.xyz'
    ];
    try {
      resolved = await Promise.any(pipedHosts.map((h) => fetchPipedM4a(h, videoId)));
    } catch (_) {}
  }

  if (resolved?.url && ctx?.waitUntil) {
    const cacheResp = new Response(JSON.stringify(resolved), {
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'public, max-age=5400'
      }
    });
    ctx.waitUntil(cache.put(cacheKey, cacheResp));
  }

  return resolved;
}

async function fetchInnerTubeM4a(videoId, clientType) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);

  const clientConfigs = {
    ANDROID_VR: {
      userAgent:
        'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
      client: {
        clientName: 'ANDROID_VR',
        clientVersion: '1.60.19',
        deviceMake: 'Oculus',
        deviceModel: 'Quest 3',
        osName: 'Android',
        osVersion: '12L',
        hl: 'en',
        gl: 'US'
      }
    },
    IOS: {
      userAgent: 'com.google.ios.youtube/19.45.4 (iPhone16,2; U; CPU iOS 18_1 like Mac OS X)',
      client: {
        clientName: 'IOS',
        clientVersion: '19.45.4',
        deviceMake: 'Apple',
        deviceModel: 'iPhone16,2',
        hl: 'en',
        gl: 'US'
      }
    }
  };

  const cfg = clientConfigs[clientType];
  try {
    const res = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': cfg.userAgent
      },
      body: JSON.stringify({
        context: { client: cfg.client },
        videoId
      })
    });
    if (!res.ok) throw new Error('InnerTube HTTP error');

    const data = await res.json();
    const formats = data?.streamingData?.adaptiveFormats || [];
    const m4a = formats
      .filter((f) => f.url && f.mimeType?.includes('audio/mp4'))
      .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));

    if (!m4a[0]?.url) throw new Error('No M4A format');
    return { url: m4a[0].url };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchPipedM4a(host, videoId) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const res = await fetch(`${host}/streams/${videoId}`, { signal: controller.signal });
    if (!res.ok) throw new Error('Piped HTTP error');
    const data = await res.json();
    const m4a = (data.audioStreams || [])
      .filter((s) => s.url && (s.mimeType?.includes('audio/mp4') || s.format === 'M4A'))
      .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
    if (!m4a[0]?.url) throw new Error('No Piped M4A');
    return { url: m4a[0].url };
  } finally {
    clearTimeout(timer);
  }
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
