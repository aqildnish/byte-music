const PIPED_HOSTS = [
  'https://pipedapi.kavin.rocks',
  'https://api.piped.private.coffee',
  'https://pipedapi.adminforge.de',
  'https://pipedapi.leptons.xyz'
];

const INVIDIOUS_HOSTS = [
  'https://inv.nadeko.net',
  'https://invidious.nerdvpn.de',
  'https://yewtu.be'
];

const COBALT_HOSTS = [
  'https://cobalt-api.kwiatekmiki.com',
  'https://cobalt.api.timelessnesses.me',
  'https://api.cobalt.tools'
];

const SAAVN_HOSTS = [
  'https://saavn.sumit.co/api',
  'https://jiosaavn-api-privatecvc2.vercel.app'
];

async function fetchJson(url, ms = 5000, init = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, {
      ...init,
      signal: ctrl.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15',
        ...(init.headers || {})
      }
    });
    if (!res.ok) return null;
    return await res.json();
  } catch (_) {
    return null;
  } finally {
    clearTimeout(t);
  }
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const q = (url.searchParams.get('q') || '').trim();
  const title = (url.searchParams.get('title') || '').trim();
  const artist = (url.searchParams.get('artist') || '').trim();

  if (!q && !title) {
    return Response.json({ urls: [] }, { status: 400 });
  }

  const origin = url.origin;
  const candidates = [];
  const searchQuery = q || `${title} ${artist} official audio`.trim();

  // 1. JioSaavn full-length 320kbps AAC
  const saavnQuery = `${title} ${artist}`.trim() || q;
  for (const base of SAAVN_HOSTS) {
    const sData = await fetchJson(`${base}/search/songs?query=${encodeURIComponent(saavnQuery)}&limit=5`, 4500);
    const songs = sData?.data?.results || sData?.results || [];
    for (const song of songs) {
      if (Number(song.duration || 0) > 0 && Number(song.duration) < 45) continue;
      const dl = song.downloadUrl || song.media_url;
      const bestUrl = Array.isArray(dl)
        ? (dl[dl.length - 1]?.url || dl[dl.length - 1]?.link)
        : (typeof dl === 'string' ? dl : null);
      if (bestUrl && !candidates.includes(bestUrl)) {
        candidates.push(bestUrl);
      }
    }
    if (candidates.length) break;
  }

  // 2. Find full-length track ID
  let videoId = null;

  for (const host of INVIDIOUS_HOSTS) {
    const list = await fetchJson(`${host}/api/v1/search?q=${encodeURIComponent(searchQuery)}&type=video`, 4500);
    const hit = Array.isArray(list)
      ? list.find((v) => v.videoId && (!v.lengthSeconds || v.lengthSeconds >= 50))
      : null;
    if (hit?.videoId) {
      videoId = hit.videoId;
      break;
    }
  }

  if (!videoId) {
    for (const host of PIPED_HOSTS) {
      const pData = await fetchJson(`${host}/search?q=${encodeURIComponent(searchQuery)}&filter=music_songs`, 4500);
      const hit = (pData?.items || []).find((i) => i.url?.includes('v=') && (!i.duration || i.duration >= 50));
      if (hit) {
        videoId = hit.url.split('v=')[1]?.split('&')[0];
        if (videoId) break;
      }
    }
  }

  if (!videoId && env?.YT_API_KEY) {
    const ytData = await fetchJson(
      `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoCategoryId=10&maxResults=3&q=${encodeURIComponent(searchQuery)}&key=${env.YT_API_KEY}`,
      4500
    );
    videoId = ytData?.items?.[0]?.id?.videoId || null;
  }

  // 3. Extract direct audio stream URLs
  if (videoId) {
    const ytWatch = `https://www.youtube.com/watch?v=${videoId}`;

    for (const host of COBALT_HOSTS) {
      const cData = await fetchJson(`${host}/`, 5000, {
        method: 'POST',
        headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: ytWatch,
          downloadMode: 'audio',
          audioFormat: 'mp3',
          audioBitrate: '256'
        })
      });
      if (cData?.url && /^https?:\/\//i.test(cData.url)) {
        candidates.push(cData.url);
        candidates.push(`${origin}/api/audio-proxy?u=${encodeURIComponent(cData.url)}`);
        break;
      }
    }

    for (const host of PIPED_HOSTS) {
      const stData = await fetchJson(`${host}/streams/${videoId}`, 5000);
      const streams = (stData?.audioStreams || []).filter((s) => s.url);
      if (!streams.length) continue;

      const mp4 = streams.find((s) => (s.mimeType || '').includes('mp4')) || streams[0];
      if (mp4?.url) {
        candidates.push(mp4.url);
        candidates.push(`${origin}/api/audio-proxy?u=${encodeURIComponent(mp4.url)}`);
        break;
      }
    }

    for (const host of INVIDIOUS_HOSTS) {
      const vData = await fetchJson(`${host}/api/v1/videos/${videoId}`, 5000);
      const formats = (vData?.adaptiveFormats || []).filter((f) => f.url && (f.type || '').startsWith('audio/'));
      if (!formats.length) continue;

      const mp4 = formats.find((f) => (f.type || '').includes('mp4')) || formats[0];
      if (mp4?.itag) {
        const localUrl = `${host}/latest_version?id=${videoId}&itag=${mp4.itag}&local=true`;
        candidates.push(localUrl);
        candidates.push(`${origin}/api/audio-proxy?u=${encodeURIComponent(localUrl)}`);
      }
      if (mp4?.url) {
        candidates.push(`${origin}/api/audio-proxy?u=${encodeURIComponent(mp4.url)}`);
      }
      break;
    }
  }

  return Response.json(
    { urls: [...new Set(candidates)] },
    { headers: { 'Access-Control-Allow-Origin': '*' } }
  );
}
