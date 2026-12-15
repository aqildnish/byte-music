export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, {
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, HEAD, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Range, Content-Type'
        }
      });
    }

    if (url.pathname === '/api/catalog-search') {
      return handleCatalogSearch(request, ctx);
    }

    if (url.pathname === '/api/resolve-audio') {
      return handleResolveAudio(request, env, ctx);
    }

    if (url.pathname === '/api/audio-proxy') {
      return handleAudioProxy(request);
    }

    if (url.pathname === '/api/yt-search') {
      return handleYtSearch(request, env, ctx);
    }

    if (url.pathname === '/api/yt-stream') {
      return handleYtStream(request, ctx);
    }

    if (url.pathname === '/api/yt-debug') {
      return handleYtDebug(request, ctx);
    }

    return env.ASSETS.fetch(request);
  }
};

const SAFARI_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1';

// ==========================================
// 0. YOUTUBE VISITOR DATA TOKEN
// ==========================================
async function getYoutubeVisitorData(ctx) {
  const cacheKey = new Request('https://bytemusic-visitor.internal/v1/token', { method: 'GET' });
  const cache = caches.default;

  const cached = await cache.match(cacheKey);
  if (cached) {
    const txt = await cached.text();
    if (txt) return txt;
  }

  try {
    const res = await fetch('https://www.youtube.com/sw.js_data', {
      headers: {
        'User-Agent': SAFARI_UA,
        'Accept-Language': 'en-US,en;q=0.9'
      }
    });
    if (res.ok) {
      const raw = await res.text();
      const match = raw.match(/"(Cg[a-zA-Z0-9_-]{12,})"/);
      if (match && match[1]) {
        const visitorData = match[1];
        if (ctx?.waitUntil) {
          ctx.waitUntil(
            cache.put(
              cacheKey,
              new Response(visitorData, {
                headers: { 'Cache-Control': 'public, max-age=1800' }
              })
            )
          );
        }
        return visitorData;
      }
    }
  } catch (_) {}

  return '';
}

// ==========================================
// 1. OFFICIAL CATALOG SEARCH (iTunes MY + US + Deezer)
// ==========================================
async function handleCatalogSearch(request, ctx) {
  const url = new URL(request.url);
  const q = (url.searchParams.get('q') || '').trim();
  const corsHeaders = {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*'
  };

  if (!q) {
    return new Response(JSON.stringify({ items: [] }), { status: 200, headers: corsHeaders });
  }

  const cacheKey = new Request(url.toString(), { method: 'GET' });
  const cache = caches.default;
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const endpoints = [
    fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(q)}&country=MY&media=music&entity=song&limit=50`, {
      headers: { 'User-Agent': SAFARI_UA }
    }).then((r) => (r.ok ? r.json() : null)).catch(() => null),

    fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(q)}&country=US&media=music&entity=song&limit=50`, {
      headers: { 'User-Agent': SAFARI_UA }
    }).then((r) => (r.ok ? r.json() : null)).catch(() => null),

    fetch(`https://api.deezer.com/search?q=${encodeURIComponent(q)}&limit=40`, {
      headers: { 'User-Agent': SAFARI_UA }
    }).then((r) => (r.ok ? r.json() : null)).catch(() => null)
  ];

  const [itunesMy, itunesUs, deezer] = await Promise.all(endpoints);
  const seen = new Set();
  const items = [];

  for (const block of [itunesMy, itunesUs]) {
    for (const item of block?.results || []) {
      if (!item.trackName || !item.artistName) continue;
      const key = `${item.trackName.toLowerCase().trim()}::${item.artistName.toLowerCase().trim()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      items.push({
        id: `itunes-song-${item.trackId}`,
        title: item.trackName,
        artist: item.artistName,
        album: item.collectionName || '',
        cover: (item.artworkUrl100 || '').replace(/^http:\/\//i, 'https://').replace(/\/\d+x\d+bb\./, '/1200x1200bb.'),
        duration: Math.round((item.trackTimeMillis || 0) / 1000),
        source: 'itunes-meta'
      });
    }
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
      cover: (track.album?.cover_xl || track.album?.cover_big || track.album?.cover_medium || '').replace(/^http:\/\//i, 'https://'),
      duration: Number(track.duration || 0),
      source: 'itunes-meta'
    });
  }

  const resp = new Response(JSON.stringify({ items }), {
    status: 200,
    headers: {
      ...corsHeaders,
      'Cache-Control': items.length ? 'public, max-age=3600, s-maxage=43200' : 'no-store'
    }
  });

  if (items.length && ctx?.waitUntil) {
    ctx.waitUntil(cache.put(cacheKey, resp.clone()));
  }

  return resp;
}

// ==========================================
// 2. STRICT MATCHING HELPERS & OFFICIAL AUDIO RESOLVER
// ==========================================
function normMatchText(str) {
  return (str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isStrictCatalogMatch(candTitle, candArtist, targetTitle, targetArtist) {
  const tTarget = normMatchText(targetTitle);
  const aTarget = normMatchText(targetArtist.split(/,|&|\bfeat\.?\b|\bft\.?\b/i)[0]);
  const tCand = normMatchText(candTitle);
  const aCand = normMatchText(candArtist);

  if (!tTarget || !tCand) return false;
  if (/\b(karaoke|instrumental|8d|slowed|reverb|nightcore|sped up|tribute|ringtone)\b/i.test(candTitle)) {
    return false;
  }

  const titleOk =
    tCand === tTarget ||
    (tTarget.length >= 3 && (tCand.includes(tTarget) || tTarget.includes(tCand)));
  const artistOk =
    !aTarget ||
    aTarget.length < 2 ||
    aCand.includes(aTarget) ||
    aTarget.includes(aCand);

  return titleOk && artistOk;
}

function scoreYtAudioCandidate(ytTitle, ytChannel, targetTitle, targetArtist) {
  const tTarget = normMatchText(targetTitle);
  const aTarget = normMatchText(targetArtist.split(/,|&|\bfeat\.?\b|\bft\.?\b/i)[0]);
  const vTitle = normMatchText(ytTitle);
  const vChan = normMatchText(ytChannel);
  const combined = `${vTitle} ${vChan}`.trim();

  if (!tTarget) return 10;

  if (/\b(karaoke|instrumental|8d audio|slowed|reverb|nightcore|sped up|tutorial|reaction)\b/i.test(ytTitle)) {
    return -100;
  }

  let score = 10;

  if (vTitle.includes(tTarget)) {
    score += 100;
  } else {
    const titleTokens = tTarget.split(' ').filter((w) => w.length > 1);
    const hits = titleTokens.filter((tok) => vTitle.includes(tok)).length;
    if (titleTokens.length && hits >= Math.ceil(titleTokens.length * 0.5)) {
      score += hits * 25;
    }
  }

  if (aTarget && aTarget.length >= 2) {
    if (combined.includes(aTarget)) {
      score += 80;
    } else {
      const artistTokens = aTarget.split(' ').filter((w) => w.length > 1);
      const aHits = artistTokens.filter((tok) => combined.includes(tok)).length;
      score += aHits * 25;
    }
  }

  if (/\b(official audio|official lyric|lyric video|lyrics|audio|topic|official video|mv)\b/i.test(ytTitle) || /topic/i.test(ytChannel)) {
    score += 30;
  }

  return score;
}

async function handleResolveAudio(request, env, ctx) {
  const url = new URL(request.url);
  const q = (url.searchParams.get('q') || '').trim();
  const title = (url.searchParams.get('title') || '').trim();
  const artist = (url.searchParams.get('artist') || '').trim();

  const corsHeaders = {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*'
  };

  if (!q && !title) {
    return new Response(JSON.stringify({ urls: [], videoIds: [] }), { status: 400, headers: corsHeaders });
  }

  const origin = url.origin;
  const candidates = [];
  const cleanTitle = title.replace(/\(.*?\)|\[.*?\]/g, '').trim() || title;
  const primaryArtist = artist.split(/,|&|\bfeat\.?\b|\bft\.?\b/i)[0].trim();
  const baseTitleArtist = `${cleanTitle} ${primaryArtist}`.trim() || q;

  // A. Check JioSaavn ONLY when both title AND artist strictly match
  const saavnHosts = [
    'https://saavn.sumit.co/api',
    'https://jiosaavn-api-privatecvc2.vercel.app'
  ];

  for (const base of saavnHosts) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 3000);
      const res = await fetch(`${base}/search/songs?query=${encodeURIComponent(baseTitleArtist)}&limit=5`, {
        signal: ctrl.signal,
        headers: { 'User-Agent': SAFARI_UA }
      });
      clearTimeout(t);
      if (!res.ok) continue;

      const sData = await res.json();
      const songs = sData?.data?.results || sData?.results || [];
      for (const song of songs) {
        if (Number(song.duration || 0) > 0 && Number(song.duration) < 45) continue;
        const sTitle = song.name || song.title || '';
        const sArtist =
          song.artists?.primary?.map((a) => a.name).join(', ') ||
          song.primaryArtists ||
          '';

        if (title && !isStrictCatalogMatch(sTitle, sArtist, cleanTitle, primaryArtist)) {
          continue;
        }

        const dl = song.downloadUrl || song.media_url;
        const bestUrl = Array.isArray(dl)
          ? (dl[dl.length - 1]?.url || dl[dl.length - 1]?.link)
          : (typeof dl === 'string' ? dl : null);
        if (bestUrl && !candidates.includes(bestUrl)) {
          candidates.push(bestUrl.replace(/^http:\/\//i, 'https://'));
        }
      }
      if (candidates.length) break;
    } catch (_) {}
  }

  // B. Search YouTube & rank matches
  const queries = [...new Set([
    `${baseTitleArtist} official audio`,
    `${baseTitleArtist} lyrics`,
    baseTitleArtist
  ])];

  const searchResults = await Promise.all(
    queries.map(async (searchQ) => {
      try {
        const searchUrl = new URL(`${origin}/api/yt-search`);
        searchUrl.searchParams.set('q', searchQ);
        const resp = await handleYtSearch(new Request(searchUrl.toString()), env, ctx);
        if (!resp.ok) return [];
        const json = await resp.json();
        return (json.items || []).filter((v) => v.id && (!v.duration || v.duration >= 45));
      } catch (_) {
        return [];
      }
    })
  );

  const scoredVideos = [];
  const seenIds = new Set();

  for (const list of searchResults) {
    for (const hit of list) {
      if (!hit?.id || seenIds.has(hit.id)) continue;
      seenIds.add(hit.id);

      const score = title
        ? scoreYtAudioCandidate(hit.title, hit.artist, cleanTitle, primaryArtist)
        : 50;

      if (score > 0) {
        scoredVideos.push({ id: hit.id, score });
      }
    }
  }

  scoredVideos.sort((a, b) => b.score - a.score);
  const topVideoIds = scoredVideos.slice(0, 5).map((v) => v.id);

  for (const vid of topVideoIds) {
    candidates.push(`${origin}/api/yt-stream?id=${encodeURIComponent(vid)}`);
  }

  return new Response(
    JSON.stringify({
      urls: candidates.slice(0, 6),
      videoIds: topVideoIds
    }),
    {
      status: 200,
      headers: corsHeaders
    }
  );
}

async function handleAudioProxy(request) {
  const url = new URL(request.url);
  const target = url.searchParams.get('u');

  if (!target || !/^https?:\/\//i.test(target)) {
    return new Response('Invalid URL', { status: 400 });
  }

  const fwdHeaders = new Headers();
  fwdHeaders.set('User-Agent', SAFARI_UA);
  const range = request.headers.get('Range');
  if (range) fwdHeaders.set('Range', range);

  const upstream = await fetch(target, { headers: fwdHeaders, redirect: 'follow' });
  const respHeaders = new Headers();
  respHeaders.set('Access-Control-Allow-Origin', '*');
  respHeaders.set('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');
  respHeaders.set('Content-Type', upstream.headers.get('Content-Type') || 'audio/mp4');
  respHeaders.set('Accept-Ranges', 'bytes');

  const contentLength = upstream.headers.get('Content-Length');
  const contentRange = upstream.headers.get('Content-Range');
  if (contentLength) respHeaders.set('Content-Length', contentLength);
  if (contentRange) respHeaders.set('Content-Range', contentRange);

  return new Response(upstream.body, {
    status: upstream.status,
    headers: respHeaders
  });
}

// ==========================================
// 3. VERIFIED YOUTUBE M4A STREAM PROXY
// ==========================================
async function handleYtStream(request, ctx) {
  const url = new URL(request.url);
  const videoId = (url.searchParams.get('id') || '').trim();

  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
    return new Response('Invalid video ID', { status: 400 });
  }

  const rangeHeader = request.headers.get('Range') || 'bytes=0-';
  const cacheKey = new Request(`https://bytemusic-stream-cache.internal/v5/${videoId}`, {
    method: 'GET'
  });
  const cache = caches.default;

  const cached = await cache.match(cacheKey);
  if (cached) {
    try {
      const saved = await cached.json();
      if (saved?.url) {
        const hit = await fetchAndVerifyAudio(saved.url, rangeHeader, saved.ua || SAFARI_UA, saved.source || 'cache');
        if (hit?.ok) {
          return buildAudioProxyResponse(hit.response, rangeHeader, hit.source);
        }
      }
    } catch (_) {}
  }

  const visitorData = await getYoutubeVisitorData(ctx);
  const resolved = await raceAllAudioSources(videoId, rangeHeader, visitorData);

  if (!resolved) {
    return new Response(JSON.stringify({ error: 'All M4A stream sources unavailable' }), {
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
  const timer = setTimeout(() => controller.abort(), 4200);
  try {
    const res = await fetch(targetUrl, {
      signal: controller.signal,
      headers: {
        Range: rangeHeader,
        'User-Agent': userAgent
      }
    });
    if (!res.ok && res.status !== 206) {
      return { ok: false, status: res.status, source: sourceName, detail: `Stream HTTP ${res.status}` };
    }

    const ctype = (res.headers.get('Content-Type') || '').toLowerCase();
    if (ctype.includes('text/html') || ctype.includes('application/json')) {
      return { ok: false, status: res.status, source: sourceName, detail: `Unexpected ${ctype}` };
    }

    return { ok: true, response: res, url: targetUrl, ua: userAgent, source: sourceName };
  } catch (err) {
    return { ok: false, status: 0, source: sourceName, detail: err?.message || 'Error' };
  } finally {
    clearTimeout(timer);
  }
}

function buildSourceTasks(videoId, rangeHeader, visitorData) {
  const cobaltHosts = [
    'https://cobalt-api.kwiatekmiki.com',
    'https://cobalt-backend.canine.tools',
    'https://api.cobalt.best'
  ];

  const pipedHosts = [
    'https://pipedapi.kavin.rocks',
    'https://api.piped.private.coffee',
    'https://pipedapi.adminforge.de',
    'https://pipedapi.leptons.xyz'
  ];

  const invidiousHosts = [
    'https://inv.nadeko.net',
    'https://invidious.nerdvpn.de',
    'https://invidious.jing.rocks',
    'https://iv.datura.network'
  ];

  return [
    resolveInnerTubeAndVerify(videoId, 'TV_EMBED', rangeHeader, visitorData),
    resolveInnerTubeAndVerify(videoId, 'VISIONOS', rangeHeader, visitorData),
    resolveInnerTubeAndVerify(videoId, 'ANDROID_VR', rangeHeader, visitorData),
    resolveInnerTubeAndVerify(videoId, 'IOS', rangeHeader, visitorData),
    ...cobaltHosts.map((h) => resolveCobaltAndVerify(h, videoId, rangeHeader)),
    ...pipedHosts.map((h) => resolvePipedAndVerify(h, videoId, rangeHeader)),
    ...invidiousHosts.map((h) => resolveInvidiousAndVerify(h, videoId, rangeHeader))
  ];
}

async function raceAllAudioSources(videoId, rangeHeader, visitorData) {
  const tasks = buildSourceTasks(videoId, rangeHeader, visitorData);
  try {
    return await Promise.any(
      tasks.map((p) =>
        p.then((res) => {
          if (!res?.ok) throw new Error(res?.detail || 'Failed');
          return res;
        })
      )
    );
  } catch (_) {
    return null;
  }
}

async function resolveInnerTubeAndVerify(videoId, clientType, rangeHeader, visitorData) {
  const sourceName = `innertube-${clientType}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3800);

  const configs = {
    TV_EMBED: {
      clientId: '85',
      clientVersion: '2.0',
      userAgent:
        'Mozilla/5.0 (SMART-TV; Linux; Tizen 6.0) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/4.0 Chrome/76.0.3809.146 TV Safari/537.36',
      client: {
        clientName: 'TVHTML5_SIMPLY_EMBEDDED_PLAYER',
        clientVersion: '2.0',
        hl: 'en',
        gl: 'MY',
        ...(visitorData ? { visitorData } : {})
      }
    },
    VISIONOS: {
      clientId: '101',
      clientVersion: '1.02',
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
      client: {
        clientName: 'VISIONOS',
        clientVersion: '1.02',
        deviceMake: 'Apple',
        deviceModel: 'RealityDevice14,1',
        osName: 'visionOS',
        osVersion: '1.0',
        hl: 'en',
        gl: 'US',
        ...(visitorData ? { visitorData } : {})
      }
    },
    ANDROID_VR: {
      clientId: '28',
      clientVersion: '1.61.48',
      userAgent:
        'com.google.android.apps.youtube.vr.oculus/1.61.48 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
      client: {
        clientName: 'ANDROID_VR',
        clientVersion: '1.61.48',
        deviceMake: 'Oculus',
        deviceModel: 'Quest 3',
        osName: 'Android',
        osVersion: '12L',
        hl: 'en',
        gl: 'US',
        ...(visitorData ? { visitorData } : {})
      }
    },
    IOS: {
      clientId: '5',
      clientVersion: '20.10.4',
      userAgent: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3 like Mac OS X)',
      client: {
        clientName: 'IOS',
        clientVersion: '20.10.4',
        deviceMake: 'Apple',
        deviceModel: 'iPhone16,2',
        osName: 'iPhone',
        osVersion: '18.3.0.22D63',
        hl: 'en',
        gl: 'US',
        ...(visitorData ? { visitorData } : {})
      }
    }
  };

  const cfg = configs[clientType];
  try {
    const headers = {
      'Content-Type': 'application/json',
      'User-Agent': cfg.userAgent,
      'X-YouTube-Client-Name': cfg.clientId,
      'X-YouTube-Client-Version': cfg.clientVersion
    };
    if (visitorData) headers['X-Goog-Visitor-Id'] = visitorData;

    const res = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
      method: 'POST',
      signal: controller.signal,
      headers,
      body: JSON.stringify({
        context: {
          client: cfg.client,
          ...(clientType === 'TV_EMBED'
            ? { thirdParty: { embedUrl: 'https://www.youtube.com/' } }
            : {})
        },
        videoId,
        contentCheckOk: true,
        racyCheckOk: true
      })
    });
    if (!res.ok) return { ok: false, status: res.status, source: sourceName, detail: `API HTTP ${res.status}` };

    const data = await res.json();
    const playStatus = data?.playabilityStatus?.status || 'UNKNOWN';
    if (playStatus !== 'OK') {
      return {
        ok: false,
        status: 403,
        source: sourceName,
        detail: `${playStatus}: ${data?.playabilityStatus?.reason || ''}`.trim()
      };
    }

    const adaptive = data?.streamingData?.adaptiveFormats || [];
    const progressive = data?.streamingData?.formats || [];
    const m4a = adaptive
      .filter((f) => f.url && f.mimeType?.includes('audio/mp4'))
      .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
    const prog = progressive.filter((f) => f.url && f.mimeType?.includes('video/mp4'));

    const candidateUrl = m4a[0]?.url || prog[0]?.url;
    if (!candidateUrl) return { ok: false, status: 200, source: sourceName, detail: 'No direct M4A URL' };

    return await fetchAndVerifyAudio(candidateUrl, rangeHeader, cfg.userAgent, sourceName);
  } catch (err) {
    return { ok: false, status: 0, source: sourceName, detail: err?.message || 'Error' };
  } finally {
    clearTimeout(timer);
  }
}

async function resolveCobaltAndVerify(host, videoId, rangeHeader) {
  const sourceName = `cobalt:${new URL(host).hostname}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch(`${host}/`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'User-Agent': 'ByteMusic/1.0'
      },
      body: JSON.stringify({
        url: `https://www.youtube.com/watch?v=${videoId}`,
        downloadMode: 'audio',
        audioFormat: 'm4a'
      })
    });
    if (!res.ok) return { ok: false, status: res.status, source: sourceName, detail: `API HTTP ${res.status}` };
    const data = await res.json();
    if (!data?.url) {
      return { ok: false, status: 200, source: sourceName, detail: data?.error?.code || 'No Cobalt URL' };
    }
    return await fetchAndVerifyAudio(data.url, rangeHeader, SAFARI_UA, sourceName);
  } catch (err) {
    return { ok: false, status: 0, source: sourceName, detail: err?.message || 'Error' };
  } finally {
    clearTimeout(timer);
  }
}

async function resolvePipedAndVerify(host, videoId, rangeHeader) {
  const sourceName = `piped:${new URL(host).hostname}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3600);
  try {
    const res = await fetch(`${host}/streams/${videoId}`, {
      signal: controller.signal,
      headers: { 'User-Agent': SAFARI_UA }
    });
    if (!res.ok) return { ok: false, status: res.status, source: sourceName, detail: `API HTTP ${res.status}` };
    const data = await res.json();
    const m4a = (data.audioStreams || [])
      .filter((s) => s.url && (s.mimeType?.includes('audio/mp4') || s.format === 'M4A'))
      .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));

    if (!m4a[0]?.url) return { ok: false, status: 200, source: sourceName, detail: 'No M4A stream' };
    return await fetchAndVerifyAudio(m4a[0].url, rangeHeader, SAFARI_UA, sourceName);
  } catch (err) {
    return { ok: false, status: 0, source: sourceName, detail: err?.message || 'Error' };
  } finally {
    clearTimeout(timer);
  }
}

async function resolveInvidiousAndVerify(host, videoId, rangeHeader) {
  const sourceName = `invidious:${new URL(host).hostname}`;
  try {
    const proxyM4aUrl = `${host}/latest_version?id=${encodeURIComponent(videoId)}&itag=140&local=true`;
    return await fetchAndVerifyAudio(proxyM4aUrl, rangeHeader, SAFARI_UA, `${sourceName}-local`);
  } catch (err) {
    return { ok: false, status: 0, source: sourceName, detail: err?.message || 'Error' };
  }
}

async function handleYtDebug(request, ctx) {
  const url = new URL(request.url);
  const videoId = (url.searchParams.get('id') || 'dQw4w9wgccc').trim();
  const visitorData = await getYoutubeVisitorData(ctx);
  const tasks = buildSourceTasks(videoId, 'bytes=0-1', visitorData);
  const results = await Promise.all(tasks);
  const winner = results.find((r) => r?.ok);

  return new Response(
    JSON.stringify(
      {
        videoId,
        visitorDataLoaded: Boolean(visitorData),
        ok: Boolean(winner),
        winner: winner?.source || null,
        probes: results.map((r) => ({
          source: r?.source,
          ok: Boolean(r?.ok),
          status: r?.status || r?.response?.status || null,
          detail: r?.detail || 'OK'
        }))
      },
      null,
      2
    ),
    {
      headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }
    }
  );
}

// ==========================================
// 4. YOUTUBE SEARCH ENDPOINT (API + InnerTube + HTML)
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

  // InnerTube WEB Search (fast JSON API, immune to HTML consent banners)
  if (!items.length) {
    try {
      const itRes = await fetch('https://www.youtube.com/youtubei/v1/search?prettyPrint=false', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
        },
        body: JSON.stringify({
          context: {
            client: {
              clientName: 'WEB',
              clientVersion: '2.20241126.01.00',
              hl: 'en',
              gl: 'MY'
            }
          },
          query
        })
      });
      if (itRes.ok) {
        const itJson = await itRes.json();
        items = extractVideosFromInitialData(itJson).slice(0, 12);
      }
    } catch (_) {}
  }

  // HTML scraping fallback
  if (!items.length) {
    try {
      const ytRes = await fetch(
        `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&hl=en&gl=US`,
        {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            'Accept-Language': 'en-US,en;q=0.9',
            Cookie: 'CONSENT=YES+cb.20210328-17-p0.en+FX+478'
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
