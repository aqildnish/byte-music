window.BytePlayer = (() => {
  const { FALLBACK_COVER, fetchHdArtwork, resolveDirectAudioTrack, searchTracks } = window.ByteAPI;
  const ByteLyrics = window.ByteLyrics;

  const SILENT_WAV =
    'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

  const FALLBACK_PIPED_INSTANCES = [
    'https://pipedapi.kavin.rocks',
    'https://api.piped.private.coffee',
    'https://pipedapi.adminforge.de',
    'https://pipedapi.leptons.xyz',
    'https://pipedapi.drgns.space'
  ];

  const INVIDIOUS_INSTANCES = [
    'https://inv.nadeko.net',
    'https://invidious.nerdvpn.de',
    'https://yewtu.be',
    'https://invidious.jing.rocks'
  ];

  const COBALT_INSTANCES = [
    'https://cobalt-api.kwiatekmiki.com',
    'https://cobalt.api.timelessnesses.me',
    'https://api.cobalt.tools'
  ];

  const PENCARI_MUSIC_BASES = [
    'https://stream1.pencarimovie.com/music',
    'https://stream.pencarimovie.com/music'
  ];

  let cachedLivePiped = null;

  const state = {
    enginePref: localStorage.getItem('bytemusic_engine') || 'hybrid',
    ytApiKey: localStorage.getItem('bytemusic_yt_api_key') || '',
    activeEngine: 'audio',
    ytVisualMode: localStorage.getItem('bytemusic_yt_visual') || 'art',
    playAttemptId: 0,
    ytPlayer: null,
    ytReady: false,
    ytTimer: null,
    ytPendingId: null,
    ytCaptionLanguage: localStorage.getItem('bytemusic_yt_captions') || 'off',
    ytPlaybackQuality: localStorage.getItem('bytemusic_yt_quality') || 'default',
    queue: [],
    currentIndex: -1,
    isPlaying: false,
    autoplay: localStorage.getItem('bytemusic_autoplay') !== 'false',
    autoplayRecommendationsFor: '',
    autoplayRecommendations: [],
    autoplayRecommendationPromise: null,
    autoplayRequestId: 0,
    shuffle: false,
    repeat: false,
    sheetMode: 'art',
    liked: JSON.parse(localStorage.getItem('bytemusic_liked') || '[]'),
    recent: JSON.parse(localStorage.getItem('bytemusic_recent') || '[]'),
    playlists: JSON.parse(localStorage.getItem('bytemusic_playlists_v1') || '[]'),
    pipCanvas: null,
    pipImg: null,
    pipImgClean: false,
    pipInterval: null,
    pipAudioCtx: null,
    onStateUpdate: null,
    onToast: null
  };

  const audio = document.getElementById('audio-player');
  const pipVideo = document.getElementById('pip-video');

  pipVideo.setAttribute('playsinline', '');
  pipVideo.setAttribute('webkit-playsinline', '');
  pipVideo.removeAttribute('disablePictureInPicture');
  pipVideo.muted = true;
  Object.assign(pipVideo.style, {
    position: 'fixed',
    bottom: '1px',
    right: '1px',
    width: '2px',
    height: '2px',
    opacity: '0.01',
    pointerEvents: 'none',
    zIndex: '-1'
  });

  function toast(msg) {
    if (state.onToast) state.onToast(msg);
  }

  function notifyUI() {
    if (state.onStateUpdate) state.onStateUpdate();
  }

  function activateIosPlaybackSession() {
    try {
      if ('audioSession' in navigator) {
        navigator.audioSession.type = 'playback';
      }
    } catch (_) {}
  }

  activateIosPlaybackSession();
  ['touchstart', 'click'].forEach((evt) => {
    document.addEventListener(evt, activateIosPlaybackSession, { passive: true });
  });

  function primeAudioGesture() {
    activateIosPlaybackSession();
    if (audio.paused) {
      audio.loop = true;
      audio.src = SILENT_WAV;
      audio.play().catch(() => {});
    }
  }

  function loadYoutubeSdk() {
    return new Promise((resolve) => {
      if (window.YT?.Player) return resolve();
      window.onYouTubeIframeAPIReady = () => resolve();
      if (!document.querySelector('script[src*="youtube.com/iframe_api"]')) {
        const s = document.createElement('script');
        s.src = 'https://www.youtube.com/iframe_api';
        document.body.appendChild(s);
      }
      setTimeout(resolve, 2500);
    });
  }

  function hideYoutubePlayer() {
    stopYtProgressLoop();
    state.ytPendingId = null;
    if (state.ytReady && state.ytPlayer) {
      try { state.ytPlayer.stopVideo(); } catch (_) {}
    }
    const hostEl = document.getElementById('yt-player-host');
    if (hostEl) {
      hostEl.classList.add('hidden');
      hostEl.style.pointerEvents = 'none';
    }
  }

  async function ensureYtPlayer() {
    if (state.ytReady && state.ytPlayer) return true;
    await loadYoutubeSdk();
    if (!window.YT?.Player) return false;

    const hostEl = document.getElementById('yt-player-host');
    if (hostEl) hostEl.classList.remove('hidden');

    return new Promise((resolve) => {
      if (state.ytPlayer) return resolve(state.ytReady);
      state.ytPlayer = new YT.Player('yt-player-host', {
        host: 'https://www.youtube-nocookie.com',
        height: '100%',
        width: '100%',
        playerVars: {
          autoplay: 1,
          controls: 1,
          enablejsapi: 1,
          fs: 1,
          modestbranding: 1,
          playsinline: 1,
          rel: 0,
          origin: window.location.origin,
          widget_referrer: window.location.href
        },
        events: {
          onReady: () => {
            state.ytReady = true;
            const iframe = state.ytPlayer.getIframe?.();
            if (iframe) {
              const allow = iframe.getAttribute('allow') || '';
              if (!allow.includes('picture-in-picture')) {
                iframe.setAttribute('allow', `${allow}; picture-in-picture`.replace(/^;\s*/, ''));
              }
            }
            syncVisualStage();
            if (state.ytPendingId && state.activeEngine === 'youtube') {
              const vid = state.ytPendingId;
              state.ytPendingId = null;
              state.ytPlayer.setVolume(Math.round(audio.volume * 100));
              state.ytPlayer.loadVideoById(vid);
            }
            resolve(true);
          },
          onStateChange: (e) => {
            if (state.activeEngine !== 'youtube') return;
            if (e.data === YT.PlayerState.PLAYING) {
              state.isPlaying = true;
              updatePlayStateUI();
              if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
              applyYoutubePreferences();
              startYtProgressLoop();
            } else if (e.data === YT.PlayerState.PAUSED) {
              state.isPlaying = false;
              updatePlayStateUI();
              if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
              stopYtProgressLoop();
            } else if (e.data === YT.PlayerState.ENDED) {
              stopYtProgressLoop();
              state.isPlaying = false;
              updatePlayStateUI();
              if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'none';
              playNext();
            }
          },
          onError: () => {
            if (state.activeEngine === 'youtube') {
              toast('YouTube embed restricted—tap Video or skip');
              setYtVisualMode('video');
            }
          }
        }
      });
      setTimeout(() => resolve(state.ytReady), 2200);
    });
  }

  function formatTime(sec) {
    if (!sec || isNaN(sec) || sec < 0) return '0:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  }

  function getCurrentTime() {
    return state.activeEngine === 'youtube' ? (state.ytPlayer?.getCurrentTime?.() || 0) : audio.currentTime;
  }

  function getCurrentTrack() {
    return state.queue[state.currentIndex] || null;
  }

  function seekToSeconds(targetSec) {
    const track = getCurrentTrack();
    const adjusted = Math.max(0, targetSec - ByteLyrics.getOffset(track));
    if (state.activeEngine === 'youtube' && state.ytReady) {
      state.ytPlayer.seekTo(adjusted, true);
      state.ytPlayer.playVideo();
    } else {
      audio.currentTime = adjusted;
      if (audio.paused) audio.play();
    }
  }

  function seekToPercent(pct) {
    if (state.activeEngine === 'youtube' && state.ytReady) {
      const dur = state.ytPlayer.getDuration?.() || 0;
      if (dur) state.ytPlayer.seekTo((pct / 100) * dur, true);
    } else if (audio.duration) {
      audio.currentTime = (pct / 100) * audio.duration;
      syncMediaSessionPosition();
    }
  }

  // Ensures the loaded audio stream is FULL-LENGTH (> 45s) and actually plays
  function playFullAudioUrlWithTimeout(url, timeoutMs = 7500) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          cleanup();
          reject(new Error('Timeout'));
        }
      }, timeoutMs);

      function cleanup() {
        clearTimeout(timer);
        audio.removeEventListener('playing', onPlaying);
        audio.removeEventListener('loadedmetadata', onMeta);
        audio.removeEventListener('error', onError);
      }

      function onMeta() {
        // Reject 30-second preview clips automatically
        if (Number.isFinite(audio.duration) && audio.duration > 0 && audio.duration < 45) {
          if (!settled) {
            settled = true;
            cleanup();
            audio.pause();
            reject(new Error('Preview clip rejected (<45s)'));
          }
        }
      }

      function onPlaying() {
        if (Number.isFinite(audio.duration) && audio.duration > 0 && audio.duration < 45) {
          onMeta();
          return;
        }
        if (!settled) {
          settled = true;
          cleanup();
          resolve();
        }
      }

      function onError() {
        if (!settled) {
          settled = true;
          cleanup();
          reject(new Error('Audio load error'));
        }
      }

      audio.loop = false;
      audio.addEventListener('loadedmetadata', onMeta);
      audio.addEventListener('playing', onPlaying);
      audio.addEventListener('error', onError);
      audio.src = url;
      audio.play().catch((err) => {
        if (!settled) {
          settled = true;
          cleanup();
          reject(err);
        }
      });
    });
  }

  async function fetchJsonFast(url, ms = 4800, options = {}) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms);
    try {
      const res = await fetch(url, { ...options, signal: ctrl.signal });
      if (!res.ok) return null;
      return await res.json();
    } catch (_) {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function getLivePipedInstances() {
    if (cachedLivePiped && cachedLivePiped.length) return cachedLivePiped;
    try {
      const list = await fetchJsonFast('https://piped-instances.kavin.rocks/', 3500);
      if (Array.isArray(list) && list.length) {
        const healthy = list
          .filter((inst) => inst.api_url && inst.up_to_date !== false)
          .slice(0, 6)
          .map((inst) => inst.api_url.replace(/\/$/, ''));
        if (healthy.length) {
          cachedLivePiped = healthy;
          return healthy;
        }
      }
    } catch (_) {}
    return FALLBACK_PIPED_INSTANCES;
  }

  async function resolvePencariMusicStream(title, artist) {
    const q = encodeURIComponent(`${title} ${artist}`.trim());
    for (const base of PENCARI_MUSIC_BASES) {
      try {
        const cat = await fetchJsonFast(`${base}/catalog/music/search/search=${q}.json`, 4200);
        const meta = cat?.metas?.[0];
        if (!meta?.id) continue;

        const st = await fetchJsonFast(`${base}/stream/music/${encodeURIComponent(meta.id)}.json`, 4500);
        const direct = (st?.streams || []).find((s) => s.url && /^https?:\/\//i.test(s.url));
        if (direct?.url) return direct.url;
      } catch (_) {}
    }
    return null;
  }

  // Resolves full-length direct audio via Cobalt API (bypasses googlevideo IP locks)
  async function resolveCobaltAudioUrl(videoId) {
    const ytUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
    const attempts = COBALT_INSTANCES.map((host) =>
      fetchJsonFast(`${host}/`, 5000, {
        method: 'POST',
        headers: {
          'Accept': 'application/json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          url: ytUrl,
          downloadMode: 'audio',
          audioFormat: 'mp3',
          audioBitrate: '256'
        })
      })
    );
    const results = await Promise.all(attempts);
    for (const data of results) {
      if (data?.url && /^https?:\/\//i.test(data.url)) {
        return data.url;
      }
    }
    return null;
  }

  // Resolves FULL-LENGTH direct audio stream URLs (M4A/MP3/Opus) for HTML5 <audio>
  // Never uses 30s previews and never opens a video iframe!
  async function resolvePureAudioUrls(title, artist) {
    const streams = [];
    const cleanTitle = title.replace(/\(.*?\)|\[.*?\]/g, '').trim();
    const primaryArtist = artist.split(/,|&|\bfeat\.?\b|\bft\.?\b/i)[0].trim();
    const query = `${cleanTitle || title} ${primaryArtist} official audio`.trim();

    const [workerRes, saavnDirect] = await Promise.all([
      fetchJsonFast(
        `/api/resolve-audio?title=${encodeURIComponent(cleanTitle || title)}&artist=${encodeURIComponent(primaryArtist)}&q=${encodeURIComponent(query)}`,
        9000
      ),
      resolveDirectAudioTrack(title, artist)
    ]);

    if (saavnDirect?.streamUrl) {
      streams.push({ url: saavnDirect.streamUrl, bitrate: saavnDirect.streamBitrate || '' });
    }

    if (Array.isArray(workerRes?.urls)) {
      workerRes.urls.forEach((u) => {
        if (u && !streams.some((stream) => stream.url === u)) streams.push({ url: u, bitrate: '' });
      });
    }

    return streams;
  }

  async function startYoutubePlayer(videoId, badgeEl) {
    audio.loop = false;
    audio.pause();
    audio.removeAttribute('src');
    state.activeEngine = 'youtube';
    syncStageVisibility();
    badgeEl.textContent = 'YOUTUBE • SCREEN ON';

    const hostEl = document.getElementById('yt-player-host');
    if (hostEl) hostEl.classList.remove('hidden');

    if (state.ytReady && state.ytPlayer) {
      state.ytPlayer.setVolume(Math.round(audio.volume * 100));
      state.ytPlayer.loadVideoById(videoId);
    } else {
      state.ytPendingId = videoId;
      await ensureYtPlayer();
    }
  }

  async function playTrackFromList(list, index) {
    primeAudioGesture();
    state.queue = list.map((t) => ({ ...t }));
    state.currentIndex = index;
    state.autoplayRecommendationsFor = '';
    state.autoplayRecommendations = [];
    await startCurrentTrack();
  }

  async function startCurrentTrack() {
    const track = getCurrentTrack();
    if (!track) return;

    const attemptId = ++state.playAttemptId;
    activateIosPlaybackSession();
    if (state.autoplay && state.currentIndex === state.queue.length - 1) {
      prepareAutoplayRecommendations(track);
    }

    const badgeEl = document.getElementById('audio-badge');

    // 1. YOUTUBE TRACKS (Explicitly from YouTube section/mode)
    if (track.source === 'youtube') {
      state.activeEngine = 'youtube';
      if (track.mediaType === 'video') setYtVisualMode('video');
      setupMediaSession(track);
      updatePlayerUI(track);
      ByteLyrics.loadForTrack(track, seekToSeconds);
      saveToRecent(track);
      notifyUI();
      await startYoutubePlayer(track.id, badgeEl);
      state.isPlaying = true;
      updatePlayStateUI();
      return;
    }

    // 2. OFFICIAL MUSIC AUDIO (Full-Length Pure HTML5 <audio> ONLY — Never 30s preview, never video!)
    hideYoutubePlayer();
    state.activeEngine = 'audio';
    syncStageVisibility();

    setupMediaSession(track);
    updatePlayerUI(track);
    ByteLyrics.loadForTrack(track, seekToSeconds);
    notifyUI();

    if (!track.isHdUpgraded) {
      fetchHdArtwork(track.title, track.artist, track.cover).then((hdUrl) => {
        if (!hdUrl || hdUrl === track.cover) return;
        const preloader = new Image();
        preloader.onload = () => {
          track.cover = hdUrl;
          track.isHdUpgraded = true;
          if (getCurrentTrack()?.id === track.id) {
            applyCoverImages(hdUrl);
            setupMediaSession(track);
          }
          saveToRecent(track);
        };
        preloader.src = hdUrl;
      });
    }
    saveToRecent(track);

    try {
      let played = false;
      let playedLossless = false;

      if (track.losslessStreamUrl) {
        badgeEl.textContent = `TRYING ${track.losslessFormat || 'LOSSLESS'} AUDIO...`;
        try {
          await playFullAudioUrlWithTimeout(track.losslessStreamUrl, 7000);
          played = true;
          playedLossless = true;
        } catch (_) {}
        if (attemptId !== state.playAttemptId) return;
      }

      if (!played && track.streamUrl) {
        badgeEl.textContent = 'LOADING OFFICIAL AUDIO...';
        try {
          await playFullAudioUrlWithTimeout(track.streamUrl, 7000);
          played = true;
        } catch (_) {
          track.streamUrl = '';
        }
        if (attemptId !== state.playAttemptId) return;
      }

      if (!played && track.source !== 'internet-archive') {
        badgeEl.textContent = 'LOADING FULL AUDIO...';
        const candidateStreams = await resolvePureAudioUrls(track.title, track.artist);
        if (attemptId !== state.playAttemptId) return;

        for (const candidate of candidateStreams) {
          if (attemptId !== state.playAttemptId) return;
          try {
            await playFullAudioUrlWithTimeout(candidate.url, 7500);
            track.streamUrl = candidate.url;
            track.streamBitrate = candidate.bitrate;
            played = true;
            break;
          } catch (_) {}
        }
      }

      if (attemptId !== state.playAttemptId) return;
      if (!played) throw new Error('Full audio stream unavailable');

      const isLosslessPlayback = playedLossless || track.source === 'internet-archive';
      const qualityLabel = isLosslessPlayback
        ? `${track.losslessFormat || 'LOSSLESS'} LOSSLESS`
        : track.streamBitrate
          ? `${String(track.streamBitrate).toUpperCase()} AAC`
          : 'QUALITY UNKNOWN';
      const sourceLabel = track.source === 'internet-archive'
        ? 'OPEN-LICENSE AUDIO • LOCK-SCREEN'
        : 'OFFICIAL AUDIO • LOCK-SCREEN';
      badgeEl.textContent = `${sourceLabel} • ${qualityLabel}`;
      state.isPlaying = true;
      updatePlayStateUI();
      if ('mediaSession' in navigator) {
        navigator.mediaSession.playbackState = 'playing';
      }
    } catch (_) {
      if (attemptId !== state.playAttemptId) return;
      badgeEl.textContent = 'AUDIO UNAVAILABLE';
      toast(track.source === 'internet-archive'
        ? 'This lossless file could not be played by your browser'
        : 'Full official audio stream busy—try again or use YouTube tab');
      state.isPlaying = false;
      updatePlayStateUI();
    }
  }

  function togglePlay() {
    const track = getCurrentTrack();
    if (!track) return;
    activateIosPlaybackSession();
    if (state.activeEngine === 'youtube' && state.ytReady) {
      if (state.isPlaying) state.ytPlayer.pauseVideo();
      else state.ytPlayer.playVideo();
    } else if (audio.src) {
      if (audio.paused) audio.play();
      else audio.pause();
    }
  }

  function playNext() {
    if (!state.queue.length) return;
    if (state.repeat === 'one') {
      seekToPercent(0);
      if (!state.isPlaying) togglePlay();
      return;
    }

    const nextIndexes = state.queue
      .map((_, index) => index)
      .filter((index) => index !== state.currentIndex);
    if (state.shuffle && nextIndexes.length) {
      state.currentIndex = nextIndexes[Math.floor(Math.random() * nextIndexes.length)];
      startCurrentTrack();
      return;
    }
    if (state.currentIndex + 1 < state.queue.length) {
      state.currentIndex += 1;
      startCurrentTrack();
      return;
    }
    if (state.repeat === 'all') {
      state.currentIndex = 0;
      startCurrentTrack();
      return;
    }
    if (!state.autoplay) {
      state.isPlaying = false;
      updatePlayStateUI();
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'none';
      return;
    }

    const currentTrack = getCurrentTrack();
    const playbackAttempt = state.playAttemptId;
    prepareAutoplayRecommendations(currentTrack).then((recommendations) => {
      if (
        state.playAttemptId !== playbackAttempt ||
        !state.autoplay ||
        getCurrentTrack()?.id !== currentTrack?.id
      ) return;
      if (state.currentIndex + 1 < state.queue.length) {
        state.currentIndex += 1;
        startCurrentTrack();
        return;
      }
      const next = recommendations[0];
      if (!next) {
        state.isPlaying = false;
        updatePlayStateUI();
        if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'none';
        toast('No autoplay recommendation found');
        return;
      }
      state.queue.push({ ...next, isAutoplay: true });
      state.currentIndex += 1;
      notifyUI();
      startCurrentTrack();
    });
  }

  function prepareAutoplayRecommendations(track) {
    if (!track || !state.autoplay) return Promise.resolve([]);
    if (state.autoplayRecommendationsFor === track.id) {
      return state.autoplayRecommendationPromise || Promise.resolve(state.autoplayRecommendations);
    }

    const requestId = ++state.autoplayRequestId;
    state.autoplayRecommendationsFor = track.id;
    state.autoplayRecommendations = [];
    state.autoplayRecommendationPromise = (async () => {
      const primaryArtist = (track.artist || '')
        .split(/,|&|\bfeat\.?\b|\bft\.?\b/i)[0]
        .replace(/- Topic/i, '')
        .trim();
      if (!primaryArtist) return [];

      const query = track.source === 'youtube'
        ? `${primaryArtist} live performance`
        : primaryArtist;
      const found = await searchTracks(query, state.enginePref, state.ytApiKey);
      if (requestId !== state.autoplayRequestId || getCurrentTrack()?.id !== track.id) return [];

      const seen = new Set([
        ...state.recent.map((item) => `${item.source}:${item.id}`),
        ...state.queue.map((item) => `${item.source}:${item.id}`)
      ]);
      const personalTracks = [
        ...state.liked,
        ...state.playlists.flatMap((playlist) => playlist.tracks || [])
      ];
      const likedArtists = new Set(state.liked.map((item) => (item.artist || '').toLowerCase()));
      const recentArtists = new Set(state.recent.map((item) => (item.artist || '').toLowerCase()));
      const currentArtist = primaryArtist.toLowerCase();

      const ranked = [...found, ...personalTracks]
        .filter((item) => item?.id && item.title && !seen.has(`${item.source}:${item.id}`))
        .map((item, index) => {
          const artist = (item.artist || '').toLowerCase();
          let score = Math.max(0, 12 - index);
          if (artist === currentArtist) score += 40;
          else if (artist.includes(currentArtist) || currentArtist.includes(artist)) score += 24;
          if (state.liked.some((liked) => liked.id === item.id && liked.source === item.source)) score += 24;
          if (state.playlists.some((playlist) =>
            (playlist.tracks || []).some((saved) => saved.id === item.id && saved.source === item.source)
          )) score += 12;
          if (likedArtists.has(artist)) score += 18;
          if (recentArtists.has(artist)) score += 6;
          if (item.source === track.source) score += 4;
          if (Number(item.duration) >= 60) score += 3;
          return { track: item, score };
        })
        .sort((a, b) => b.score - a.score)
        .map(({ track: item }) => item);

      state.autoplayRecommendations = ranked;
      return ranked;
    })().catch((error) => {
      if (requestId === state.autoplayRequestId) {
        state.autoplayRecommendations = [];
        state.autoplayRecommendationPromise = null;
      }
      console.error('Unable to prepare autoplay recommendations', error);
      return [];
    });
    return state.autoplayRecommendationPromise;
  }

  function toggleAutoplay() {
    state.autoplay = !state.autoplay;
    localStorage.setItem('bytemusic_autoplay', String(state.autoplay));
    if (state.autoplay && getCurrentTrack() && state.currentIndex === state.queue.length - 1) {
      prepareAutoplayRecommendations(getCurrentTrack());
    }
    notifyUI();
    toast(`Autoplay ${state.autoplay ? 'On' : 'Off'}`);
  }

  function playPrev() {
    if (getCurrentTime() > 3) {
      seekToPercent(0);
      return;
    }
    if (!state.queue.length) return;
    state.currentIndex = (state.currentIndex - 1 + state.queue.length) % state.queue.length;
    startCurrentTrack();
  }

  function playNextInQueue(track) {
    if (!track) return;
    if (!state.queue.length) {
      playTrackFromList([track], 0);
      return;
    }
    state.queue.splice(state.currentIndex + 1, 0, { ...track });
    toast(`Playing "${track.title}" next`);
    notifyUI();
  }

  function addToQueue(track) {
    if (!track) return;
    if (!state.queue.length) {
      playTrackFromList([track], 0);
      return;
    }
    state.queue.push({ ...track });
    toast(`Added "${track.title}" to queue`);
    notifyUI();
  }

  function removeFromQueue(idx) {
    if (idx < 0 || idx >= state.queue.length) return;
    if (idx === state.currentIndex) {
      state.queue.splice(idx, 1);
      if (!state.queue.length) {
        state.currentIndex = -1;
        audio.pause();
        hideYoutubePlayer();
      } else {
        state.currentIndex = idx % state.queue.length;
        startCurrentTrack();
      }
    } else {
      state.queue.splice(idx, 1);
      if (idx < state.currentIndex) state.currentIndex--;
    }
    notifyUI();
  }

  function clearUpcomingQueue() {
    const cur = getCurrentTrack();
    if (cur) {
      state.queue = [cur];
      state.currentIndex = 0;
    } else {
      state.queue = [];
      state.currentIndex = -1;
    }
    toast('Upcoming queue cleared');
    notifyUI();
  }

  // ==========================================
  // CUSTOM PLAYLISTS MANAGEMENT
  // ==========================================
  function savePlaylists() {
    localStorage.setItem('bytemusic_playlists_v1', JSON.stringify(state.playlists));
    notifyUI();
  }

  function createPlaylist(name, initialTrack = null) {
    const clean = (name || '').trim();
    if (!clean) return null;
    const pl = {
      id: `pl-${Date.now()}`,
      name: clean,
      tracks: initialTrack ? [{ ...initialTrack }] : []
    };
    state.playlists.unshift(pl);
    savePlaylists();
    toast(initialTrack ? `Created "${clean}" & added song` : `Playlist "${clean}" created`);
    return pl;
  }

  function addTrackToPlaylist(playlistId, track) {
    if (!track) return;
    const pl = state.playlists.find((p) => p.id === playlistId);
    if (!pl) return;
    if (pl.tracks.some((t) => t.id === track.id)) {
      toast(`Already in "${pl.name}"`);
      return;
    }
    pl.tracks.push({ ...track });
    savePlaylists();
    toast(`Added to "${pl.name}"`);
  }

  function removeTrackFromPlaylist(playlistId, trackIdx) {
    const pl = state.playlists.find((p) => p.id === playlistId);
    if (!pl) return;
    pl.tracks.splice(trackIdx, 1);
    savePlaylists();
    toast('Removed from playlist');
  }

  function deletePlaylist(playlistId) {
    state.playlists = state.playlists.filter((p) => p.id !== playlistId);
    savePlaylists();
    toast('Playlist deleted');
  }

  // ==========================================
  // FAVORITES & RECENT
  // ==========================================
  function isLiked(track) {
    return track && state.liked.some((t) => t.id === track.id);
  }

  function toggleFavorite(track) {
    if (!track) return;
    if (isLiked(track)) {
      state.liked = state.liked.filter((t) => t.id !== track.id);
      toast('Removed from Favorites');
    } else {
      state.liked.unshift({ ...track });
      toast('Added to Favorites');
    }
    localStorage.setItem('bytemusic_liked', JSON.stringify(state.liked));
    updateFavoriteButtons(getCurrentTrack());
    notifyUI();
  }

  function saveToRecent(track) {
    state.recent = [track, ...state.recent.filter((t) => t.id !== track.id)].slice(0, 12);
    localStorage.setItem('bytemusic_recent', JSON.stringify(state.recent));
    notifyUI();
  }

  function clearRecent() {
    state.recent = [];
    localStorage.removeItem('bytemusic_recent');
    notifyUI();
  }

  function syncMediaSessionPosition() {
    if (!('mediaSession' in navigator)) return;
    const isYoutube = state.activeEngine === 'youtube' && state.ytReady;
    const dur = isYoutube ? (state.ytPlayer.getDuration?.() || 0) : audio.duration;
    const cur = isYoutube ? (state.ytPlayer.getCurrentTime?.() || 0) : audio.currentTime;
    if (Number.isFinite(dur) && dur > 0 && cur >= 0 && cur <= dur) {
      try {
        navigator.mediaSession.setPositionState({
          duration: dur,
          playbackRate: state.isPlaying ? 1 : 0,
          position: cur
        });
      } catch (_) {}
    }
  }

  function updateProgressBar(cur, dur) {
    const pct = dur ? (cur / dur) * 100 : 0;
    document.getElementById('mini-progress').style.width = `${pct}%`;
    document.getElementById('seek-slider').value = pct;
    document.getElementById('time-current').textContent = formatTime(cur);
    document.getElementById('time-remaining').textContent = `-${formatTime(dur ? dur - cur : 0)}`;
    ByteLyrics.syncHighlight(cur, getCurrentTrack(), state.sheetMode === 'lyrics');
  }

  function startYtProgressLoop() {
    stopYtProgressLoop();
    state.ytTimer = setInterval(() => {
      if (state.activeEngine === 'youtube' && state.ytReady) {
        updateProgressBar(state.ytPlayer.getCurrentTime?.() || 0, state.ytPlayer.getDuration?.() || 0);
        syncMediaSessionPosition();
      }
    }, 250);
  }

  function stopYtProgressLoop() {
    if (state.ytTimer) {
      clearInterval(state.ytTimer);
      state.ytTimer = null;
    }
  }

  audio.addEventListener('loadedmetadata', syncMediaSessionPosition);
  audio.addEventListener('seeked', syncMediaSessionPosition);
  audio.addEventListener('play', () => {
    if (state.activeEngine === 'audio' && audio.src !== SILENT_WAV) {
      state.isPlaying = true;
      updatePlayStateUI();
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
      syncMediaSessionPosition();
    }
  });
  audio.addEventListener('pause', () => {
    if (state.activeEngine === 'audio' && audio.src !== SILENT_WAV) {
      state.isPlaying = false;
      updatePlayStateUI();
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
      syncMediaSessionPosition();
    }
  });
  audio.addEventListener('ended', () => {
    if (state.activeEngine === 'audio' && audio.src !== SILENT_WAV) {
      state.isPlaying = false;
      updatePlayStateUI();
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'none';
      playNext();
    }
  });
  audio.addEventListener('timeupdate', () => {
    if (state.activeEngine === 'audio' && audio.src !== SILENT_WAV) {
      updateProgressBar(audio.currentTime, audio.duration);
    }
  });

  function setupMediaSession(track) {
    if (!('mediaSession' in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist,
      album: 'ByteMusic',
      artwork: track.cover ? [{ src: track.cover, sizes: '512x512', type: 'image/jpeg' }] : []
    });
    navigator.mediaSession.setActionHandler('play', () => {
      activateIosPlaybackSession();
      if (state.activeEngine === 'audio') audio.play();
      else if (state.ytReady) state.ytPlayer.playVideo();
    });
    navigator.mediaSession.setActionHandler('pause', () => {
      if (state.activeEngine === 'audio') audio.pause();
      else if (state.ytReady) state.ytPlayer.pauseVideo();
    });
    navigator.mediaSession.setActionHandler('previoustrack', playPrev);
    navigator.mediaSession.setActionHandler('nexttrack', playNext);
    navigator.mediaSession.setActionHandler('seekto', (d) => {
      if (d.seekTime == null) return;
      if (state.activeEngine === 'audio') {
        audio.currentTime = d.seekTime;
        syncMediaSessionPosition();
      } else if (state.ytReady) {
        state.ytPlayer.seekTo(d.seekTime, true);
        syncMediaSessionPosition();
      }
    });
  }

  function renderPipFrame() {
    if (!state.pipCanvas) return;
    const ctx = state.pipCanvas.getContext('2d');
    const w = 512,
      h = 512;

    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#fa243c');
    bg.addColorStop(0.5, '#3b0764');
    bg.addColorStop(1, '#09090b');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    if (state.pipImgClean && state.pipImg && state.pipImg.complete && state.pipImg.naturalWidth > 0) {
      try {
        ctx.save();
        ctx.globalAlpha = 0.9;
        ctx.drawImage(state.pipImg, 0, 0, w, h);
        ctx.restore();
      } catch (_) {
        state.pipImgClean = false;
      }
    }

    const grad = ctx.createLinearGradient(0, 160, 0, h);
    grad.addColorStop(0, 'rgba(0,0,0,0.08)');
    grad.addColorStop(0.5, 'rgba(0,0,0,0.72)');
    grad.addColorStop(1, 'rgba(0,0,0,0.95)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    const track = getCurrentTrack();
    if (track) {
      const activeLyric = ByteLyrics.getActiveLineText();
      if (activeLyric) {
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 26px -apple-system, BlinkMacSystemFont, sans-serif';
        ctx.fillText(activeLyric.slice(0, 32), 28, 365);
      }

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 24px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.fillText(track.title.slice(0, 28), 28, 426);

      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.font = '600 18px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.fillText(track.artist.slice(0, 34), 28, 458);

      const cur = getCurrentTime();
      const dur = state.activeEngine === 'youtube' ? (state.ytPlayer?.getDuration?.() || 1) : (audio.duration || 1);
      const pct = Math.min(1, Math.max(0, cur / dur));

      ctx.fillStyle = 'rgba(255,255,255,0.25)';
      ctx.fillRect(28, 482, w - 56, 6);
      ctx.fillStyle = '#fa243c';
      ctx.fillRect(28, 482, (w - 56) * pct, 6);
    }
  }

  function buildCombinedPipStream() {
    const stream = state.pipCanvas.captureStream(15);
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        if (!state.pipAudioCtx) state.pipAudioCtx = new AudioCtx();
        if (state.pipAudioCtx.state === 'suspended') state.pipAudioCtx.resume();
        const dest = state.pipAudioCtx.createMediaStreamDestination();
        const osc = state.pipAudioCtx.createOscillator();
        const gain = state.pipAudioCtx.createGain();
        gain.gain.value = 0.0001;
        osc.connect(gain);
        gain.connect(dest);
        osc.start();
        const audioTrack = dest.stream.getAudioTracks()[0];
        if (audioTrack) stream.addTrack(audioTrack);
      }
    } catch (_) {}
    return stream;
  }

  function cleanupPip() {
    clearInterval(state.pipInterval);
    state.pipInterval = null;
    pipVideo.pause();
  }

  async function toggleFloatingPiP() {
    if (state.activeEngine === 'youtube') {
      setYtVisualMode('video');
      toast('Switch to Video mode and tap fullscreen for YouTube PiP');
      return;
    }

    if (pipVideo.webkitPresentationMode === 'picture-in-picture') {
      pipVideo.webkitSetPresentationMode('inline');
      cleanupPip();
      return;
    }
    if (document.pictureInPictureElement) {
      document.exitPictureInPicture().catch(() => {});
      cleanupPip();
      return;
    }

    if (!state.pipCanvas) {
      state.pipCanvas = document.createElement('canvas');
      state.pipCanvas.width = 512;
      state.pipCanvas.height = 512;
    }
    renderPipFrame();

    if (!pipVideo.srcObject && state.pipCanvas.captureStream) {
      pipVideo.srcObject = buildCombinedPipStream();
    }

    clearInterval(state.pipInterval);
    state.pipInterval = setInterval(renderPipFrame, 250);

    try {
      await pipVideo.play();
      if (typeof pipVideo.webkitSetPresentationMode === 'function') {
        pipVideo.webkitSetPresentationMode('picture-in-picture');
        return;
      }
      if (document.pictureInPictureEnabled && pipVideo.requestPictureInPicture) {
        await pipVideo.requestPictureInPicture();
        return;
      }
      throw new Error('PiP unavailable');
    } catch (_) {
      cleanupPip();
      toast('Floating PiP is not supported in this view');
    }
  }

  pipVideo.addEventListener('leavepictureinpicture', cleanupPip);
  pipVideo.addEventListener('webkitpresentationmodechanged', () => {
    if (pipVideo.webkitPresentationMode !== 'picture-in-picture') cleanupPip();
  });

  function applyCoverImages(coverUrl) {
    const src = coverUrl || FALLBACK_COVER;
    const miniCover = document.getElementById('mini-cover');
    const sheetCover = document.getElementById('sheet-cover');
    const compactCover = document.getElementById('compact-cover');

    [miniCover, sheetCover, compactCover].forEach((el) => {
      if (!el) return;
      el.onerror = () => {
        el.onerror = null;
        el.src = FALLBACK_COVER;
      };
      el.src = src;
    });

    state.pipImgClean = false;
    const img = new Image();
    img.crossOrigin = 'Anonymous';
    img.onload = () => {
      state.pipImg = img;
      state.pipImgClean = true;
      updateMeshColors(img);
    };
    img.onerror = () => {
      state.pipImgClean = false;
      document.documentElement.style.setProperty('--c1', '250, 36, 60');
      document.documentElement.style.setProperty('--c2', '88, 28, 135');
    };
    img.src = src;
  }

  function updateMeshColors(img) {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 24;
      canvas.height = 24;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, 24, 24);
      const data = ctx.getImageData(0, 0, 24, 24).data;

      let r1 = 0, g1 = 0, b1 = 0, c1 = 0;
      let r2 = 0, g2 = 0, b2 = 0, c2 = 0;

      for (let i = 0; i < data.length; i += 16) {
        const max = Math.max(data[i], data[i + 1], data[i + 2]);
        const min = Math.min(data[i], data[i + 1], data[i + 2]);
        if (max > 35 && min < 225) {
          if (i < data.length / 2) {
            r1 += data[i]; g1 += data[i + 1]; b1 += data[i + 2]; c1++;
          } else {
            r2 += data[i]; g2 += data[i + 1]; b2 += data[i + 2]; c2++;
          }
        }
      }
      if (c1 > 0) document.documentElement.style.setProperty('--c1', `${Math.round(r1 / c1)}, ${Math.round(g1 / c1)}, ${Math.round(b1 / c1)}`);
      if (c2 > 0) document.documentElement.style.setProperty('--c2', `${Math.round(r2 / c2)}, ${Math.round(g2 / c2)}, ${Math.round(b2 / c2)}`);
    } catch (_) {
      document.documentElement.style.setProperty('--c1', '250, 36, 60');
      document.documentElement.style.setProperty('--c2', '88, 28, 135');
    }
  }

  function updatePlayerUI(track) {
    document.getElementById('mini-player').classList.remove('hidden');
    document.getElementById('mini-title').textContent = track.title;
    document.getElementById('mini-artist').textContent = track.artist;

    document.getElementById('sheet-title').textContent = track.title;
    document.getElementById('sheet-artist').textContent = track.artist;

    document.getElementById('compact-title').textContent = track.title;
    document.getElementById('compact-artist').textContent = track.artist;

    applyCoverImages(track.cover);
    updateFavoriteButtons(track);
  }

  function updatePlayStateUI() {
    const pauseSvg = '<path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/>';
    const playSvg = '<path d="M8 5v14l11-7z"/>';
    document.getElementById('mini-play-icon').innerHTML = state.isPlaying ? pauseSvg : playSvg;
    document.getElementById('sheet-play-icon').innerHTML = state.isPlaying ? pauseSvg : playSvg;

    const artBox = document.getElementById('sheet-art-box');
    artBox.classList.toggle('playing', state.isPlaying);
    artBox.classList.toggle('paused', !state.isPlaying);
  }

  function updateFavoriteButtons(track) {
    const fav = isLiked(track);
    [
      document.getElementById('sheet-like'),
      document.getElementById('compact-like'),
      document.getElementById('mini-like')
    ].forEach((btn) => {
      if (!btn) return;
      const svg = btn.querySelector('svg');
      svg.setAttribute('fill', fav ? '#fa243c' : 'none');
      svg.setAttribute('stroke', fav ? '#fa243c' : 'currentColor');
    });
  }

  function syncVisualStage() {
    const toggleWrap = document.getElementById('yt-visual-toggle');
    const btnArt = document.getElementById('btn-visual-art');
    const btnVideo = document.getElementById('btn-visual-video');
    const ytHost = document.getElementById('yt-player-host');
    const sheetCover = document.getElementById('sheet-cover');

    const isYt = state.activeEngine === 'youtube';
    toggleWrap.classList.toggle('hidden', !isYt);
    document.getElementById('youtube-video-controls').classList.toggle('hidden', !isYt);

    if (!isYt) {
      document.getElementById('sheet-art-box').classList.add('aspect-square');
      document.getElementById('sheet-art-box').classList.remove('aspect-video');
      sheetCover.classList.remove('hidden');
      if (ytHost) ytHost.classList.add('hidden');
      return;
    }

    const showVideo = state.ytVisualMode === 'video';
    document.getElementById('sheet-art-box').classList.toggle('aspect-video', showVideo);
    document.getElementById('sheet-art-box').classList.toggle('aspect-square', !showVideo);
    btnArt.className = !showVideo
      ? 'px-3.5 py-1 rounded-full bg-white text-black transition'
      : 'px-3.5 py-1 rounded-full text-white/75 transition';
    btnVideo.className = showVideo
      ? 'px-3.5 py-1 rounded-full bg-white text-black transition'
      : 'px-3.5 py-1 rounded-full text-white/75 transition';

    if (ytHost) {
      ytHost.classList.remove('hidden');
      ytHost.style.opacity = showVideo ? '1' : '0.01';
      ytHost.style.pointerEvents = showVideo ? 'auto' : 'none';
      ytHost.style.zIndex = showVideo ? '20' : '1';
    }
    sheetCover.style.zIndex = showVideo ? '1' : '15';
    sheetCover.classList.remove('hidden');
  }

  function setYtVisualMode(mode) {
    state.ytVisualMode = mode;
    localStorage.setItem('bytemusic_yt_visual', mode);
    syncVisualStage();
  }

  function applyYoutubePreferences() {
    if (!state.ytReady || !state.ytPlayer) return;
    if (state.ytCaptionLanguage === 'off') {
      state.ytPlayer.unloadModule?.('captions');
    } else {
      state.ytPlayer.loadModule?.('captions');
      if (state.ytCaptionLanguage !== 'auto') {
        state.ytPlayer.setOption?.('captions', 'track', { languageCode: state.ytCaptionLanguage });
      }
    }
    if (state.ytPlaybackQuality !== 'default') {
      state.ytPlayer.setPlaybackQuality?.(state.ytPlaybackQuality);
    }
  }

  function setYoutubeCaptions(language) {
    state.ytCaptionLanguage = language;
    localStorage.setItem('bytemusic_yt_captions', language);
    applyYoutubePreferences();
  }

  function setYoutubeQuality(quality) {
    state.ytPlaybackQuality = quality;
    localStorage.setItem('bytemusic_yt_quality', quality);
    applyYoutubePreferences();
  }

  function syncStageVisibility() {
    const stageArt = document.getElementById('stage-art');
    const isArt = state.sheetMode === 'art';

    if (isArt) {
      stageArt.className = 'flex flex-col items-center justify-center h-full gap-3';
    } else if (state.activeEngine === 'youtube') {
      stageArt.className = 'opacity-0 pointer-events-none absolute inset-0 -z-10 flex flex-col items-center justify-center';
    } else {
      stageArt.className = 'hidden flex flex-col items-center justify-center h-full gap-3';
    }

    syncVisualStage();

    document.getElementById('stage-lyrics').classList.toggle('hidden', state.sheetMode !== 'lyrics');
    document.getElementById('stage-queue').classList.toggle('hidden', state.sheetMode !== 'queue');

    document.getElementById('sheet-compact-header').classList.toggle('hidden', isArt);
    document.getElementById('sheet-standard-meta').classList.toggle('hidden', !isArt);

    document.getElementById('btn-mode-lyrics').className = `p-2.5 rounded-xl transition ${state.sheetMode === 'lyrics' ? 'bg-white text-black' : 'text-white/60 hover:text-white'}`;
    document.getElementById('btn-mode-queue').className = `p-2.5 rounded-xl transition ${state.sheetMode === 'queue' ? 'bg-white text-black' : 'text-white/60 hover:text-white'}`;
  }

  function setSheetMode(mode) {
    state.sheetMode = state.sheetMode === mode ? 'art' : mode;
    syncStageVisibility();
  }

  function setVolume(vol) {
    audio.volume = vol;
    if (state.ytReady && state.ytPlayer?.setVolume) {
      state.ytPlayer.setVolume(Math.round(vol * 100));
    }
  }

  return {
    state,
    formatTime,
    getCurrentTime,
    getCurrentTrack,
    primeAudioGesture,
    ensureYtPlayer,
    playTrackFromList,
    togglePlay,
    playNext,
    toggleAutoplay,
    playPrev,
    seekToSeconds,
    seekToPercent,
    playNextInQueue,
    addToQueue,
    removeFromQueue,
    clearUpcomingQueue,
    createPlaylist,
    addTrackToPlaylist,
    removeTrackFromPlaylist,
    deletePlaylist,
    isLiked,
    toggleFavorite,
    clearRecent,
    setSheetMode,
    setYtVisualMode,
    setYoutubeCaptions,
    setYoutubeQuality,
    setVolume,
    toggleFloatingPiP
  };
})();
