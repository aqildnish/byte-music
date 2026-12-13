(() => {
  const { FALLBACK_COVER, fetchHdArtwork, searchTracks, fetchLyrics } = window.ByteAPI;

  const state = {
    enginePref: localStorage.getItem('bytemusic_engine') || 'hybrid',
    activeEngine: 'audio',
    ytPlayer: null,
    ytReady: false,
    ytTimer: null,
    queue: [],
    currentIndex: -1,
    isPlaying: false,
    shuffle: false,
    repeat: false,
    sheetMode: 'art',
    lyrics: [],
    activeLyricIdx: -1,
    liked: JSON.parse(localStorage.getItem('bytemusic_liked') || '[]'),
    recent: JSON.parse(localStorage.getItem('bytemusic_recent') || '[]'),
    localTracks: []
  };

  const audio = document.getElementById('audio-player');

  // ==========================================
  // 1. YOUTUBE FALLBACK PLAYER INITIALIZATION
  // ==========================================
  function initYtPlayer() {
    if (state.ytPlayer || !window.YT?.Player) return;
    state.ytPlayer = new YT.Player('yt-player-host', {
      height: '1',
      width: '1',
      playerVars: { autoplay: 1, controls: 0, disablekb: 1, fs: 0, modestbranding: 1, playsinline: 1, rel: 0 },
      events: {
        onReady: () => { state.ytReady = true; },
        onStateChange: (e) => {
          if (state.activeEngine !== 'youtube') return;
          if (e.data === YT.PlayerState.PLAYING) {
            state.isPlaying = true;
            updatePlayStateUI();
            startYtProgressLoop();
          } else if (e.data === YT.PlayerState.PAUSED) {
            state.isPlaying = false;
            updatePlayStateUI();
            stopYtProgressLoop();
          } else if (e.data === YT.PlayerState.ENDED) {
            stopYtProgressLoop();
            playNext();
          }
        },
        onError: () => {
          if (state.activeEngine === 'youtube') {
            showToast('Track restricted—skipping to next');
            setTimeout(playNext, 800);
          }
        }
      }
    });
  }

  window.onYouTubeIframeAPIReady = initYtPlayer;
  if (window.YT?.Player) initYtPlayer();

  // ==========================================
  // 2. HELPERS & SEARCH
  // ==========================================
  function showToast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.remove('opacity-0');
    clearTimeout(t._timer);
    t._timer = setTimeout(() => t.classList.add('opacity-0'), 2200);
  }

  function formatTime(sec) {
    if (!sec || isNaN(sec) || sec < 0) return '0:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  }

  async function handleSearch(query) {
    const statusEl = document.getElementById('search-status');
    const resultsEl = document.getElementById('search-results');
    const browseEl = document.getElementById('browse-categories');
    const cancelBtn = document.getElementById('btn-search-cancel');

    if (!query.trim()) {
      resultsEl.innerHTML = '';
      statusEl.classList.add('hidden');
      browseEl.classList.remove('hidden');
      cancelBtn.classList.add('hidden');
      return;
    }

    browseEl.classList.add('hidden');
    cancelBtn.classList.remove('hidden');
    statusEl.textContent = `Searching "${query}"...`;
    statusEl.classList.remove('hidden');

    const tracks = await searchTracks(query, state.enginePref);
    if (tracks.length) {
      statusEl.classList.add('hidden');
      renderTrackRows(resultsEl, tracks);
    } else {
      statusEl.textContent = `No results found for "${query}". Try another search.`;
      resultsEl.innerHTML = '';
    }
  }

  // ==========================================
  // 3. PLAYBACK & HD ARTWORK UPGRADE ENGINE
  // ==========================================
  function stopAllPlayback() {
    audio.pause();
    stopYtProgressLoop();
    if (state.ytReady && state.ytPlayer?.stopVideo) {
      try { state.ytPlayer.stopVideo(); } catch (_) {}
    }
  }

  async function playTrackFromList(list, index) {
    state.queue = [...list];
    state.currentIndex = index;
    await startCurrentTrack();
  }

  async function startCurrentTrack() {
    const track = state.queue[state.currentIndex];
    if (!track) return;

    stopAllPlayback();
    updatePlayerUI(track);
    renderSheetQueue();
    loadTrackLyrics(track);

    // Upgrade to 1000x1000 HD Apple Music cover asynchronously
    if (!track.isLocal && !track.isHdUpgraded) {
      fetchHdArtwork(track.title, track.artist, track.cover).then((hdUrl) => {
        if (!hdUrl || hdUrl === track.cover) return;
        const preloader = new Image();
        preloader.onload = () => {
          track.cover = hdUrl;
          track.isHdUpgraded = true;
          if (state.queue[state.currentIndex]?.id === track.id) {
            applyCoverImages(hdUrl);
            setupMediaSession(track);
          }
          saveToRecent(track);
        };
        preloader.src = hdUrl;
      });
    }
    saveToRecent(track);

    const badgeEl = document.getElementById('audio-badge');
    try {
      if (track.isLocal) {
        state.activeEngine = 'audio';
        badgeEl.textContent = 'LOSSLESS • LOCAL';
        audio.src = track.localUrl;
        await audio.play();
      } else if (track.source === 'saavn' && track.streamUrl) {
        state.activeEngine = 'audio';
        badgeEl.textContent = '320KBPS AAC • AD-FREE';
        audio.src = track.streamUrl;
        await audio.play();
      } else {
        state.activeEngine = 'youtube';
        badgeEl.textContent = 'YOUTUBE STREAM';
        if (!state.ytReady) {
          showToast('Initializing player...');
          await new Promise(r => setTimeout(r, 1200));
        }
        if (state.ytReady && state.ytPlayer) {
          state.ytPlayer.setVolume(Math.round(audio.volume * 100));
          state.ytPlayer.loadVideoById(track.id);
        } else {
          throw new Error('Player still loading—tap again');
        }
      }

      state.isPlaying = true;
      updatePlayStateUI();
      setupMediaSession(track);
    } catch (err) {
      showToast(err.message || 'Tap play to start');
      state.isPlaying = false;
      updatePlayStateUI();
    }
  }

  function togglePlay() {
    const track = state.queue[state.currentIndex];
    if (!track) return;
    if (state.activeEngine === 'youtube' && state.ytReady) {
      if (state.isPlaying) state.ytPlayer.pauseVideo();
      else state.ytPlayer.playVideo();
    } else if (audio.src) {
      if (audio.paused) audio.play();
      else audio.pause();
    }
  }

  function seekToPercent(pct) {
    if (state.activeEngine === 'youtube' && state.ytReady) {
      const dur = state.ytPlayer.getDuration?.() || 0;
      if (dur) state.ytPlayer.seekTo((pct / 100) * dur, true);
    } else if (audio.duration) {
      audio.currentTime = (pct / 100) * audio.duration;
    }
  }

  function playNext() {
    if (!state.queue.length) return;
    if (state.repeat === 'one') {
      seekToPercent(0);
      if (!state.isPlaying) togglePlay();
      return;
    }
    state.currentIndex = state.shuffle
      ? Math.floor(Math.random() * state.queue.length)
      : (state.currentIndex + 1) % state.queue.length;
    startCurrentTrack();
  }

  function playPrev() {
    const curTime = state.activeEngine === 'youtube'
      ? (state.ytPlayer?.getCurrentTime?.() || 0)
      : audio.currentTime;
    if (curTime > 3) {
      seekToPercent(0);
      return;
    }
    if (!state.queue.length) return;
    state.currentIndex = (state.currentIndex - 1 + state.queue.length) % state.queue.length;
    startCurrentTrack();
  }

  function updateProgressBar(cur, dur) {
    const pct = dur ? (cur / dur) * 100 : 0;
    document.getElementById('mini-progress').style.width = `${pct}%`;
    document.getElementById('seek-slider').value = pct;
    document.getElementById('time-current').textContent = formatTime(cur);
    document.getElementById('time-remaining').textContent = `-${formatTime(dur ? dur - cur : 0)}`;
    syncLyricsHighlight(cur);
  }

  function startYtProgressLoop() {
    stopYtProgressLoop();
    state.ytTimer = setInterval(() => {
      if (state.activeEngine === 'youtube' && state.ytReady) {
        updateProgressBar(state.ytPlayer.getCurrentTime?.() || 0, state.ytPlayer.getDuration?.() || 0);
      }
    }, 300);
  }

  function stopYtProgressLoop() {
    if (state.ytTimer) { clearInterval(state.ytTimer); state.ytTimer = null; }
  }

  audio.addEventListener('play', () => { if (state.activeEngine === 'audio') { state.isPlaying = true; updatePlayStateUI(); } });
  audio.addEventListener('pause', () => { if (state.activeEngine === 'audio') { state.isPlaying = false; updatePlayStateUI(); } });
  audio.addEventListener('ended', () => { if (state.activeEngine === 'audio') playNext(); });
  audio.addEventListener('timeupdate', () => {
    if (state.activeEngine === 'audio') updateProgressBar(audio.currentTime, audio.duration);
  });

  function setupMediaSession(track) {
    if (!('mediaSession' in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist,
      album: 'ByteMusic',
      artwork: track.cover ? [{ src: track.cover, sizes: '1000x1000', type: 'image/jpeg' }] : []
    });
    navigator.mediaSession.setActionHandler('play', togglePlay);
    navigator.mediaSession.setActionHandler('pause', togglePlay);
    navigator.mediaSession.setActionHandler('previoustrack', playPrev);
    navigator.mediaSession.setActionHandler('nexttrack', playNext);
    navigator.mediaSession.setActionHandler('seekto', (d) => {
      if (d.seekTime != null && state.activeEngine === 'audio') audio.currentTime = d.seekTime;
    });
  }

  // ==========================================
  // 4. FLUID MESH COLOR & COVER HELPERS
  // ==========================================
  function applyCoverImages(coverUrl) {
    const src = coverUrl || FALLBACK_COVER;
    document.getElementById('mini-cover').src = src;
    document.getElementById('sheet-cover').src = src;
    document.getElementById('compact-cover').src = src;
    updateMeshColors(src);
  }

  function updateMeshColors(imgUrl) {
    if (!imgUrl) return;
    const img = new Image();
    img.crossOrigin = 'Anonymous';
    img.src = imgUrl;
    img.onload = () => {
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
          const max = Math.max(data[i], data[i+1], data[i+2]);
          const min = Math.min(data[i], data[i+1], data[i+2]);
          if (max > 35 && min < 225) {
            if (i < data.length / 2) { r1 += data[i]; g1 += data[i+1]; b1 += data[i+2]; c1++; }
            else { r2 += data[i]; g2 += data[i+1]; b2 += data[i+2]; c2++; }
          }
        }
        if (c1 > 0) document.documentElement.style.setProperty('--c1', `${Math.round(r1/c1)}, ${Math.round(g1/c1)}, ${Math.round(b1/c1)}`);
        if (c2 > 0) document.documentElement.style.setProperty('--c2', `${Math.round(r2/c2)}, ${Math.round(g2/c2)}, ${Math.round(b2/c2)}`);
      } catch (_) {
        document.documentElement.style.setProperty('--c1', '250, 36, 60');
        document.documentElement.style.setProperty('--c2', '88, 28, 135');
      }
    };
  }

  // ==========================================
  // 5. SYNCED LYRICS UI
  // ==========================================
  async function loadTrackLyrics(track) {
    const container = document.getElementById('stage-lyrics');
    state.lyrics = [];
    state.activeLyricIdx = -1;
    container.innerHTML = '<p class="text-white/50 text-lg font-bold text-center mt-24">Loading lyrics...</p>';

    try {
      const res = await fetchLyrics(track.title, track.artist);
      if (res.type === 'synced') {
        state.lyrics = res.lines;
        container.innerHTML = state.lyrics.map((line, idx) => `
          <p data-idx="${idx}" data-time="${line.time}"
             class="lyric-line text-[26px] sm:text-3xl font-bold cursor-pointer leading-tight tracking-tight">
            ${line.text}
          </p>
        `).join('') + '<div class="h-36"></div>';

        container.querySelectorAll('.lyric-line').forEach(el => {
          el.addEventListener('click', () => {
            const targetSec = parseFloat(el.dataset.time);
            if (state.activeEngine === 'youtube' && state.ytReady) {
              state.ytPlayer.seekTo(targetSec, true);
              state.ytPlayer.playVideo();
            } else {
              audio.currentTime = targetSec;
              if (audio.paused) audio.play();
            }
          });
        });
      } else {
        container.innerHTML = `<div class="space-y-5 text-white/85 text-2xl font-bold leading-snug whitespace-pre-line pb-24">${res.text}</div>`;
      }
    } catch (_) {
      container.innerHTML = '<p class="text-white/45 text-lg font-bold text-center mt-24">Lyrics not available for this song.</p>';
    }
  }

  function syncLyricsHighlight(currentTime) {
    if (!state.lyrics.length) return;
    let idx = -1;
    for (let i = 0; i < state.lyrics.length; i++) {
      if (currentTime >= state.lyrics[i].time) idx = i;
      else break;
    }
    if (idx !== -1 && idx !== state.activeLyricIdx) {
      state.activeLyricIdx = idx;
      const lines = document.getElementById('stage-lyrics').querySelectorAll('.lyric-line');
      lines.forEach((el, i) => el.classList.toggle('active', i === idx));
      if (state.sheetMode === 'lyrics' && lines[idx]) {
        lines[idx].scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
  }

  // ==========================================
  // 6. UI RENDERING & LISTS
  // ==========================================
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

  function setSheetMode(mode) {
    state.sheetMode = state.sheetMode === mode ? 'art' : mode;
    const isArt = state.sheetMode === 'art';
    document.getElementById('stage-art').classList.toggle('hidden', !isArt);
    document.getElementById('stage-lyrics').classList.toggle('hidden', state.sheetMode !== 'lyrics');
    document.getElementById('stage-queue').classList.toggle('hidden', state.sheetMode !== 'queue');

    document.getElementById('sheet-compact-header').classList.toggle('hidden', isArt);
    document.getElementById('sheet-standard-meta').classList.toggle('hidden', !isArt);

    document.getElementById('btn-mode-lyrics').className = `p-2.5 rounded-xl transition ${state.sheetMode === 'lyrics' ? 'bg-white text-black' : 'text-white/60 hover:text-white'}`;
    document.getElementById('btn-mode-queue').className = `p-2.5 rounded-xl transition ${state.sheetMode === 'queue' ? 'bg-white text-black' : 'text-white/60 hover:text-white'}`;
  }

  function isLiked(track) {
    return state.liked.some(t => t.id === track.id);
  }

  function toggleFavoriteCurrent() {
    const track = state.queue[state.currentIndex];
    if (!track || track.isLocal) {
      if (track?.isLocal) showToast('Local files stay in Local Audio');
      return;
    }
    if (isLiked(track)) {
      state.liked = state.liked.filter(t => t.id !== track.id);
      showToast('Removed from Favorites');
    } else {
      state.liked.unshift(track);
      showToast('Added to Favorites');
    }
    localStorage.setItem('bytemusic_liked', JSON.stringify(state.liked));
    updateFavoriteButtons(track);
    renderLibrary();
  }

  function updateFavoriteButtons(track) {
    const fav = track && isLiked(track);
    [document.getElementById('sheet-like'), document.getElementById('compact-like')].forEach(btn => {
      const svg = btn.querySelector('svg');
      svg.setAttribute('fill', fav ? '#fa243c' : 'none');
      svg.setAttribute('stroke', fav ? '#fa243c' : 'currentColor');
    });
  }

  function saveToRecent(track) {
    if (track.isLocal) return;
    state.recent = [track, ...state.recent.filter(t => t.id !== track.id)].slice(0, 12);
    localStorage.setItem('bytemusic_recent', JSON.stringify(state.recent));
    renderHomeRecent();
  }

  function renderTrackRows(container, tracks, activeIdx = -1) {
    if (!tracks.length) {
      container.innerHTML = '<p class="text-xs text-zinc-500 text-center py-8">No songs found.</p>';
      return;
    }
    container.innerHTML = tracks.map((t, idx) => `
      <div data-idx="${idx}" class="track-row flex items-center gap-3 py-2.5 active:bg-white/5 transition cursor-pointer">
        <img src="${t.cover || FALLBACK_COVER}" alt="" class="w-12 h-12 rounded-[8px] object-cover bg-zinc-900 flex-shrink-0" loading="lazy" />
        <div class="min-w-0 flex-1">
          <p class="text-[15px] font-medium ${idx === activeIdx ? 'text-[#fa243c]' : 'text-white'} truncate">${t.title}</p>
          <p class="text-[13px] text-zinc-400 truncate">${t.artist}</p>
        </div>
        <span class="text-xs text-zinc-500 tabular-nums">${t.duration ? formatTime(t.duration) : ''}</span>
      </div>
    `).join('');

    container.querySelectorAll('.track-row').forEach(row => {
      row.addEventListener('click', () => playTrackFromList(tracks, parseInt(row.dataset.idx, 10)));
    });
  }

  function renderSquareGrid(container, tracks) {
    if (!tracks.length) {
      container.innerHTML = '<p class="col-span-2 text-xs text-zinc-500 text-center py-8">Favorite or play songs to fill your library.</p>';
      return;
    }
    container.innerHTML = tracks.map((t, idx) => `
      <div data-idx="${idx}" class="grid-card space-y-1.5 cursor-pointer active:opacity-75 transition">
        <div class="aspect-square w-full rounded-xl overflow-hidden bg-zinc-900 border border-white/10 shadow-md">
          <img src="${t.cover || FALLBACK_COVER}" alt="" class="w-full h-full object-cover" loading="lazy" />
        </div>
        <div>
          <p class="text-[13px] font-medium text-white truncate leading-tight">${t.title}</p>
          <p class="text-[12px] text-zinc-400 truncate leading-tight mt-0.5">${t.artist}</p>
        </div>
      </div>
    `).join('');

    container.querySelectorAll('.grid-card').forEach(card => {
      card.addEventListener('click', () => playTrackFromList(tracks, parseInt(card.dataset.idx, 10)));
    });
  }

  function renderHomeRecent() {
    const sec = document.getElementById('home-recent-section');
    const grid = document.getElementById('home-recent-grid');
    if (!state.recent.length) { sec.classList.add('hidden'); return; }
    sec.classList.remove('hidden');
    renderSquareGrid(grid, state.recent.slice(0, 6));
  }

  function renderLibrary() {
    document.getElementById('liked-count').textContent = state.liked.length;
    document.getElementById('btn-play-all-liked').classList.toggle('hidden', state.liked.length === 0);
    renderSquareGrid(document.getElementById('library-grid'), state.liked);
  }

  function renderSheetQueue() {
    renderTrackRows(document.getElementById('sheet-queue-list'), state.queue, state.currentIndex);
  }

  // ==========================================
  // 7. NAVIGATION, GESTURES & EVENTS
  // ==========================================
  function switchTab(tab) {
    document.querySelectorAll('.nav-btn').forEach(b => {
      const active = b.dataset.tab === tab;
      b.classList.toggle('text-[#fa243c]', active);
      b.classList.toggle('text-zinc-500', !active);
    });
    ['home', 'search', 'library', 'local'].forEach(v => {
      document.getElementById(`view-${v}`).classList.toggle('hidden', v !== tab);
    });
    if (tab === 'library') renderLibrary();
  }

  document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  document.querySelectorAll('.quick-mix, .cat-card').forEach(btn => {
    btn.addEventListener('click', () => {
      const q = btn.dataset.q;
      switchTab('search');
      document.getElementById('search-input').value = q;
      handleSearch(q);
    });
  });

  let searchTimer;
  document.getElementById('search-input').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => handleSearch(e.target.value), 420);
  });
  document.getElementById('btn-search-cancel').addEventListener('click', () => {
    const inp = document.getElementById('search-input');
    inp.value = '';
    handleSearch('');
  });

  document.getElementById('lib-row-liked').addEventListener('click', () => {
    if (state.liked.length) playTrackFromList(state.liked, 0);
    else showToast('Tap the star on any song to favorite it');
  });
  document.getElementById('btn-play-all-liked').addEventListener('click', () => {
    if (state.liked.length) playTrackFromList(state.liked, 0);
  });
  document.getElementById('lib-row-local').addEventListener('click', () => switchTab('local'));

  document.getElementById('local-file-input').addEventListener('change', (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    state.localTracks = files.map((file, i) => ({
      id: `local-${Date.now()}-${i}`,
      source: 'local',
      title: file.name.replace(/\.[^/.]+$/, ''),
      artist: 'Local Device File',
      cover: FALLBACK_COVER,
      duration: 0,
      isLocal: true,
      localUrl: URL.createObjectURL(file)
    }));
    renderTrackRows(document.getElementById('local-list'), state.localTracks);
    showToast(`Loaded ${files.length} audio file(s)`);
  });

  const sheet = document.getElementById('player-sheet');
  document.getElementById('mini-tap-area').addEventListener('click', () => sheet.classList.add('open'));
  document.getElementById('sheet-drag-handle').addEventListener('click', () => sheet.classList.remove('open'));

  let startY = 0, currentY = 0;
  const dragZone = document.getElementById('sheet-drag-handle');
  dragZone.addEventListener('touchstart', (e) => {
    startY = e.touches[0].clientY;
    sheet.classList.add('dragging');
  }, { passive: true });
  dragZone.addEventListener('touchmove', (e) => {
    currentY = Math.max(0, e.touches[0].clientY - startY);
    sheet.style.transform = `translateY(${currentY}px)`;
  }, { passive: true });
  dragZone.addEventListener('touchend', () => {
    sheet.classList.remove('dragging');
    sheet.style.transform = '';
    if (currentY > 90) sheet.classList.remove('open');
    currentY = 0;
  });

  document.getElementById('mini-play-pause').addEventListener('click', togglePlay);
  document.getElementById('btn-play-pause').addEventListener('click', togglePlay);
  document.getElementById('mini-next').addEventListener('click', playNext);
  document.getElementById('btn-next').addEventListener('click', playNext);
  document.getElementById('btn-prev').addEventListener('click', playPrev);
  document.getElementById('sheet-like').addEventListener('click', toggleFavoriteCurrent);
  document.getElementById('compact-like').addEventListener('click', toggleFavoriteCurrent);

  document.getElementById('seek-slider').addEventListener('input', (e) => seekToPercent(parseFloat(e.target.value)));
  document.getElementById('volume-slider').addEventListener('input', (e) => {
    const vol = parseFloat(e.target.value);
    audio.volume = vol;
    if (state.ytReady && state.ytPlayer?.setVolume) state.ytPlayer.setVolume(Math.round(vol * 100));
  });

  document.getElementById('btn-mode-lyrics').addEventListener('click', () => setSheetMode('lyrics'));
  document.getElementById('btn-mode-queue').addEventListener('click', () => setSheetMode('queue'));

  document.getElementById('btn-shuffle').addEventListener('click', (e) => {
    state.shuffle = !state.shuffle;
    e.currentTarget.className = `px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${state.shuffle ? 'bg-white text-black' : 'bg-white/10 text-white/70'}`;
  });
  document.getElementById('btn-repeat').addEventListener('click', (e) => {
    state.repeat = state.repeat === false ? 'all' : state.repeat === 'all' ? 'one' : false;
    document.getElementById('repeat-label').textContent = state.repeat === 'one' ? 'Repeat 1' : 'Repeat';
    e.currentTarget.className = `px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition ${state.repeat ? 'bg-white text-black' : 'bg-white/10 text-white/70'}`;
  });

  document.getElementById('btn-clear-recent').addEventListener('click', () => {
    state.recent = [];
    localStorage.removeItem('bytemusic_recent');
    renderHomeRecent();
  });
  document.getElementById('btn-settings').addEventListener('click', () => {
    document.getElementById('engine-pref-select').value = state.enginePref;
    document.getElementById('settings-modal').classList.remove('hidden');
  });
  document.getElementById('btn-close-settings').addEventListener('click', () => {
    state.enginePref = document.getElementById('engine-pref-select').value;
    localStorage.setItem('bytemusic_engine', state.enginePref);
    document.getElementById('settings-modal').classList.add('hidden');
    showToast('Engine settings saved');
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
  renderHomeRecent();
  renderLibrary();
})();
