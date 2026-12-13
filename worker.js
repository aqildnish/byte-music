export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, {
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
          'Access-Control-Allow-Headers': 'Range, Content-Type'
        }
      });
    }

    if (url.pathname === '/api/yt-search') {
      return handleYtSearch(request, env, ctx);
    }

    if (url.pathname === '/api/yt-stream') {
      return handleYtStream(request, ctx);
    }

    if (url.pathname === '/api/yt-debug') {
      return handleYtDebug(request);
    }

    return env.ASSETS.fetch(request);
  }
};

const SAFARI_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';

// ==========================================
// 1. VERIFIED YOUTUBE M4A STREAM PROXY
// ==========================================
async function handleYtStream(request, ctx) {
  const url = new URL(request.url);
  const videoId = (url.searchParams.get('id') || '').trim();

  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
    return new Response('Invalid video ID', { status: 400 });
  }

  const rangeHeader = request.headers.get('Range') || 'bytes=0-';
  const cacheKey = new Request(`https://bytemusic-stream-cache.internal/v2/${videoId}`, {
    method: 'GET'
  });
  const cache = caches.default;

  // 1. Try cached working stream URL first (fast path for scrubbing & chunked Range requests)
  const cached = await cache.match(cacheKey);
  if (cached) {
    try {
      const saved = await cached.json();
      if (saved?.url) {
        const hit = await fetchAndVerifyAudio(saved.url, rangeHeader, saved.ua || SAFARI_UA, saved.source || 'cache');
        if (hit) {
          return buildAudioProxyResponse(hit.response, rangeHeader, hit.source);
        }
      }
    } catch (_) {}
  }

  // 2. Race all extraction & proxy engines in parallel and keep the first one that actually streams audio bytes
  const resolved = await raceAllAudioSources(videoId, rangeHeader);

  if (!resolved) {
    return new Response(JSON.stringify({ error: 'All M4A stream sources blocked or unavailable' }), {
      status: 502,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*'
      }
    });
  }

  if (ctx?.waitUntil) {
    const cacheResp = new Response(
      JSON.stringify({ url: resolved.url, ua: resolved.ua, source: resolved.source }),
      {
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'public, max-age=3600'
        }
      }
    );
    ctx.waitUntil(cache.put(cacheKey, cacheResp));
  }

  return buildAudioProxyResponse(resolved.response, rangeHeader, resolved.source);
}

async function buildAudioProxyResponse(upstream, rangeHeader, sourceTag) {
  const headers = new Headers();
  const rawType = upstream.headers.get('Content-Type') || 'audio/mp4';
  headers.set('Content-Type', rawType.includes('video/mp4') ? 'audio/mp4' : rawType);
  headers.set('Accept-Ranges', 'bytes');
  headers.set('Cache-Control', 'no-store');
  headers.set('Access-Control-Allow-Origin', '*');
  headers.set('X-Stream-Source', sourceTag);

  // If iOS Safari sent a 2-byte metadata probe ("bytes=0-1") and upstream returned 200 instead of 206,
  // synthesize a compliant 206 Partial Content response so Safari never aborts on metadata load.
  if (upstream.status === 200 && rangeHeader === 'bytes=0-1') {
    const totalLen = upstream.headers.get('Content-Length');
    const reader = upstream.body?.getReader();
    if (reader) {
      const { value } = await reader.read();
      reader.cancel().catch(() => {});
      const slice = value ? value.slice(0, 2) : new Uint8Array(0);
      headers.set('Content-Length', String(slice.byteLength));
      if (totalLen) {
        headers.set('Content-Range', `bytes 0-${Math.max(0, slice.byteLength - 1)}/${totalLen}`);
      }
      return new Response(slice, { status: 206, headers });
    }
  }

  const contentLength = upstream.headers.get('Content-Length');
  const contentRange = upstream.headers.get('Content-Range');
  if (contentLength) headers.set('Content-Length', contentLength);
  if (contentRange) headers.set('Content-Range', contentRange);

  return new Response(upstream.body, {
    status: upstream.status,
    headers
  });
}

async function fetchAndVerifyAudio(targetUrl, rangeHeader, userAgent, sourceName) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch(targetUrl, {
      signal: controller.signal,
      headers: {
        Range: rangeHeader,
        'User-Agent': userAgent
      }
    });
    if (!res.ok && res.status !== 206) return null;

    const ctype = (res.headers.get('Content-Type') || '').toLowerCase();
    // Reject HTML error pages or JSON responses disguised as 200 OK
    if (ctype.includes('text/html') || ctype.includes('application/json')) return null;

    return { response: res, url: targetUrl, ua: userAgent, source: sourceName };
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function raceAllAudioSources(videoId, rangeHeader) {
  const pipedHosts = [
    'https://pipedapi.kavin.rocks',
    'https://api.piped.private.coffee',
    'https://pipedapi.tokhmi.xyz',
    'https://pipedapi.adminforge.de',
    'https://pipedapi.leptons.xyz',
    'https://pipedapi.drgns.space'
  ];

  const invidiousHosts = [
    'https://inv.nadeko.net',
    'https://invidious.nerdvpn.de',
    'https://invidious.jing.rocks',
    'https://iv.datura.network',
    'https://invidious.privacyredirect.com'
  ];

  const tasks = [
    resolveInnerTubeAndVerify(videoId, 'VISIONOS', rangeHeader),
    resolveInnerTubeAndVerify(videoId, 'TVHTML5', rangeHeader),
    ...pipedHosts.map((h) => resolvePipedAndVerify(h, videoId, rangeHeader)),
    ...invidiousHosts.map((h) => resolveInvidiousAndVerify(h, videoId, rangeHeader))
  ];

  try {
    return await Promise.any(
      tasks.map((p) =>
        p.then((res) => {
          if (!res) throw new Error('Source failed');
          return res;
        })
      )
    );
  } catch (_) {
    return null;
  }
}

async function resolveInnerTubeAndVerify(videoId, clientType, rangeHeader) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);

  const configs = {
    VISIONOS: {
      clientId: '101',
      clientVersion: '1.02',
      userAgent: SAFARI_UA,
      client: {
        clientName: 'VISIONOS',
        clientVersion: '1.02',
        deviceMake: 'Apple',
        deviceModel: 'RealityDevice14,1',
        osName: 'visionOS',
        osVersion: '1.0',
        hl: 'en',
        gl: 'US'
      }
    },
    TVHTML5: {
      clientId: '7',
      clientVersion: '7.20250219.14.00',
      userAgent:
        'Mozilla/5.0 (SMART-TV; LINUX; Tizen 7.0) AppleWebKit/537.36 (KHTML, like Gecko) 94.0.4606.31/7.0 TV Safari/537.36',
      client: {
        clientName: 'TVHTML5',
        clientVersion: '7.20250219.14.00',
        hl: 'en',
        gl: 'US'
      }
    }
  };

  const cfg = configs[clientType];
  try {
    const res = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': cfg.userAgent,
        'X-YouTube-Client-Name': cfg.clientId,
        'X-YouTube-Client-Version': cfg.clientVersion
      },
      body: JSON.stringify({
        context: { client: cfg.client },
        videoId
      })
    });
    if (!res.ok) return null;

    const data = await res.json();
    const adaptive = data?.streamingData?.adaptiveFormats || [];
    const progressive = data?.streamingData?.formats || [];

    // Prefer dedicated audio/mp4 (M4A), fallback to progressive mp4 (which contains AAC audio)
    const m4a = adaptive
      .filter((f) => f.url && f.mimeType?.includes('audio/mp4'))
      .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
    const prog = progressive.filter((f) => f.url && f.mimeType?.includes('video/mp4'));

    const candidateUrl = m4a[0]?.url || prog[0]?.url;
    if (!candidateUrl) return null;

    return await fetchAndVerifyAudio(candidateUrl, rangeHeader, cfg.userAgent, `innertube-${clientType}`);
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function resolvePipedAndVerify(host, videoId, rangeHeader) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3800);
  try {
    const res = await fetch(`${host}/streams/${videoId}`, {
      signal: controller.signal,
      headers: { 'User-Agent': SAFARI_UA }
    });
    if (!res.ok) return null;
    const data = await res.json();
    const m4a = (data.audioStreams || [])
      .filter((s) => s.url && (s.mimeType?.includes('audio/mp4') || s.format === 'M4A'))
      .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));

    if (!m4a[0]?.url) return null;
    return await fetchAndVerifyAudio(m4a[0].url, rangeHeader, SAFARI_UA, `piped:${new URL(host).hostname}`);
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function resolveInvidiousAndVerify(host, videoId, rangeHeader) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3800);
  try {
    // Invidious local=true streams M4A (itag 140) through the Invidious server itself, bypassing googlevideo IP locks
    const proxyM4aUrl = `${host}/latest_version?id=${encodeURIComponent(videoId)}&itag=140&local=true`;
    const directProxyHit = await fetchAndVerifyAudio(
      proxyM4aUrl,
      rangeHeader,
      SAFARI_UA,
      `invidious-local:${new URL(host).hostname}`
    );
    if (directProxyHit) return directProxyHit;

    const res = await fetch(`${host}/api/v1/videos/${videoId}?fields=adaptiveFormats`, {
      signal: controller.signal,
      headers: { 'User-Agent': SAFARI_UA }
    });
    if (!res.ok) return null;
    const data = await res.json();
    const m4a = (data.adaptiveFormats || [])
      .filter((f) => f.url && (f.itag === 140 || f.type?.includes('audio/mp4')))
      .sort((a, b) => Number(b.bitrate || 0) - Number(a.bitrate || 0));

    if (!m4a[0]?.url) return null;
    const fullUrl = m4a[0].url.startsWith('/') ? `${host}${m4a[0].url}` : m4a[0].url;
    return await fetchAndVerifyAudio(fullUrl, rangeHeader, SAFARI_UA, `invidious:${new URL(host).hostname}`);
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Diagnostic helper: visit /api/yt-debug?id=dQw4w9wgccc to inspect active stream source
async function handleYtDebug(request) {
  const url = new URL(request.url);
  const videoId = (url.searchParams.get('id') || 'dQw4w9wgccc').trim();
  const resolved = await raceAllAudioSources(videoId, 'bytes=0-1');
  return new Response(
    JSON.stringify({
      videoId,
      ok: Boolean(resolved),
      source: resolved?.source || null,
      status: resolved?.response?.status || null,
      contentType: resolved?.response?.headers?.get('Content-Type') || null
    }),
    {
      headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }
    }
  );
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
