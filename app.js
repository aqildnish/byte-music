(() => {
  const {
    FALLBACK_COVER,
    fetchHdArtwork,
    fetchTrendingTopPicks,
    fetchArtistProfile,
    fetchAlbumTracks,
    resolveBestYoutubeAudioUrl,
    searchDualCatalog,
    searchTracks,
    fetchLyrics,
    searchLyricsCandidates,
    parseLRC
  } = window.ByteAPI;

  const SILENT_WAV =
    'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

  const state = {
    enginePref: localStorage.getItem('bytemusic_engine') || 'hybrid',
    ytApiKey: localStorage.getItem('bytemusic_yt_api_key') || '',
    activeEngine: 'audio',
    playAttemptId: 0,
    ytPlayer: null,
    ytReady: false,
    ytTimer: null,
    ytPendingId: null,
    queue: [],
    currentIndex: -1,
    isPlaying: false,
    shuffle: false,
    repeat: false,
    sheetMode: 'art',
    searchFilter: 'all',
    searchResultsData: { official: [], youtube: [] },
    officialVisibleCount: 15,
    youtubeVisibleCount: 8,
    lyrics: [],
    activeLyricIdx: -1,
    lyricOffsets: JSON.parse(localStorage.getItem('bytemusic_lyric_offsets') || '{}'),
    liked: JSON.parse(localStorage.getItem('bytemusic_liked') || '[]'),
    recent: JSON.parse(localStorage.getItem('bytemusic_recent') || '[]'),
    topPicks: JSON.parse(localStorage.getItem('bytemusic_top_picks') || '[]'),
    localTracks: [],
    pipCanvas: null,
    pipImg: null,
    pipImgClean: false,
    pipInterval: null,
    pipAudioCtx: null
  };

  const audio = document.getElementById('audio-player');
  const pipVideo = document.getElementById('pip-video');

  pipVideo.classList.remove('hidden');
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

  // ==========================================
  // 1. iOS AUDIO SESSION API
  // ==========================================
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

  // ==========================================
  // 2. YOUTUBE IFRAME FALLBACK ENGINE
  // ==========================================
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

  async function ensureYtPlayer() {
    if (state.ytReady && state.ytPlayer) return true;
    await loadYoutubeSdk();
    if (!window.YT?.Player) return false;

    return new Promise((resolve) => {
      if (state.ytPlayer) return resolve(state.ytReady);
      state.ytPlayer = new YT.Player('yt-player-host', {
        height: '100%',
        width: '100%',
        playerVars: {
          autoplay: 1,
          controls: 1,
          fs: 1,
          modestbranding: 1,
          playsinline: 1,
          rel: 0,
          origin: window.location.origin
        },
        events: {
          onReady: () => {
            state.ytReady = true;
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
              showToast('YouTube track unavailable—skipping');
              setTimeout(playNext, 900);
            }
          }
        }
      });
      setTimeout(() => resolve(state.ytReady), 2200);
    });
  }

  // ==========================================
  // 3. HELPERS & DYNAMIC TOP PICKS
  // ==========================================
  function showToast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.remove('opacity-0');
    clearTimeout(t._timer);
    t._timer = setTimeout(() => t.classList.add('opacity-0'), 3000);
  }

  function formatTime(sec) {
    if (!sec || isNaN(sec) || sec < 0) return '0:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderTopPicks(picks) {
    const listEl = document.getElementById('home-picks-list');
    if (!picks?.length) return;
    listEl.innerHTML = picks.map((p, idx) => `
      <button data-pick-idx="${idx}" class="top-pick-card relative flex-shrink-0 w-64 h-72 rounded-2xl overflow-hidden bg-zinc-900 border border-white/10 text-left flex flex-col justify-between p-4 shadow-xl active:scale-[0.98] transition">
        <img src="${p.cover}" alt="${escapeHtml(p.title)}" class="absolute inset-0 w-full h-full object-cover" loading="lazy" />
        <div class="absolute inset-0 bg-gradient-to-t from-black/95 via-black/35 to-black/30"></div>
        <div class="relative z-10 flex items-center justify-between">
          <span class="px-2.5 py-1 rounded-full bg-black/50 backdrop-blur-md text-[10px] font-bold uppercase tracking-widest text-white/95 border border-white/10">${escapeHtml(p.tag)}</span>
          <span class="w-8 h-8 rounded-full bg-[#fa243c] text-white flex items-center justify-center shadow-lg">
            <svg class="w-4 h-4 ml-0.5" fill="currentColor" viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>
          </span>
        </div>
        <div class="relative z-10">
          <h3 class="text-xl font-extrabold leading-tight line-clamp-2 text-white drop-shadow">${escapeHtml(p.title)}</h3>
          <p class="text-xs font-medium text-white/80 truncate mt-1">${escapeHtml(p.artist)}</p>
        </div>
      </button>
    `).join('');

    listEl.querySelectorAll('.top-pick-card').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const pick = picks[parseInt(btn.dataset.pickIdx, 10)];
        if (!pick) return;
        activateIosPlaybackSession();
        if (audio.paused) {
          audio.loop = true;
          audio.src = SILENT_WAV;
          audio.play().catch(() => {});
        }
        showToast(`Playing ${pick.title}...`);
        const results = await searchTracks(pick.query, state.enginePref, state.ytApiKey);
        if (results.length) {
          results[0].cover = pick.cover;
          results[0].isHdUpgraded = true;
          playTrackFromList(results, 0);
        } else {
          switchTab('search');
          document.getElementById('search-input').value = pick.query;
          handleSearch(pick.query);
        }
      });
    });
  }

  async function initTopPicks() {
    if (state.topPicks.length) renderTopPicks(state.topPicks);
    if (typeof fetchTrendingTopPicks === 'function') {
      const fresh = await fetchTrendingTopPicks();
      if (fresh.length) {
        state.topPicks = fresh;
        localStorage.setItem('bytemusic_top_picks', JSON.stringify(fresh));
        renderTopPicks(fresh);
      }
    }
  }

  // ==========================================
  // 4. ARTIST PROFILE & ALBUM DISCOGRAPHY MODAL
  // ==========================================
  function ensureArtistModal() {
    let modal = document.getElementById('artist-profile-modal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'artist-profile-modal';
    modal.className = 'hidden fixed inset-0 z-[70] bg-zinc-950/95 backdrop-blur-xl overflow-y-auto pb-28';
    modal.innerHTML = `
      <div class="sticky top-0 z-20 flex items-center justify-between px-4 py-3 bg-zinc-950/85 backdrop-blur-lg border-b border-white/10">
        <button id="btn-close-artist-modal" class="flex items-center gap-1.5 text-sm font-semibold text-[#fa243c] active:opacity-70">
          <svg class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="2.4" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M15 19l-7-7 7-7"/></svg>
          <span>Back</span>
        </button>
        <span id="artist-modal-header-title" class="text-sm font-bold text-white truncate max-w-[60%]">Artist</span>
        <div class="w-12"></div>
      </div>
      <div id="artist-modal-body" class="px-4 pt-4 space-y-6"></div>
    `;
    document.body.appendChild(modal);

    document.getElementById('btn-close-artist-modal').addEventListener('click', () => {
      modal.classList.add('hidden');
    });
    return modal;
  }

  async function openArtistProfile(artistName) {
    if (!artistName || !fetchArtistProfile) return;
    const modal = ensureArtistModal();
    const bodyEl = document.getElementById('artist-modal-body');
    const headerTitleEl = document.getElementById('artist-modal-header-title');

    headerTitleEl.textContent = artistName;
    modal.classList.remove('hidden');
    bodyEl.innerHTML = `
      <div class="flex flex-col items-center justify-center py-20 space-y-3">
        <div class="w-8 h-8 border-2 border-[#fa243c] border-t-transparent rounded-full animate-spin"></div>
        <p class="text-sm text-zinc-400 font-medium">Loading ${escapeHtml(artistName)}'s discography...</p>
      </div>
    `;

    try {
      const profile = await fetchArtistProfile(artistName);
      headerTitleEl.textContent = profile.name;

      let html = `
        <div class="relative rounded-2xl overflow-hidden bg-zinc-900 border border-white/10 p-5 flex items-end gap-4 shadow-xl">
          <img src="${profile.heroCover}" alt="" class="w-24 h-24 rounded-2xl object-cover shadow-lg border border-white/15 flex-shrink-0" />
          <div class="min-w-0 flex-1">
            <span class="px-2 py-0.5 rounded-full bg-[#fa243c]/20 text-[#fa243c] text-[10px] font-bold uppercase tracking-wider">${escapeHtml(profile.genre)}</span>
            <h1 class="text-2xl font-extrabold text-white truncate mt-1">${escapeHtml(profile.name)}</h1>
            <p class="text-xs text-zinc-400 mt-0.5">${profile.albums.length} Albums & EPs • ${profile.singles.length} Singles</p>
          </div>
        </div>
      `;

      if (profile.topSongs.length) {
        html += `
          <div class="space-y-2">
            <div class="flex items-center justify-between">
              <h2 class="text-base font-bold text-white">Top Songs</h2>
              <button id="btn-artist-play-top" class="px-3 py-1 rounded-full bg-[#fa243c] text-white text-xs font-bold active:opacity-80">Play Top</button>
            </div>
            <div id="artist-top-songs" class="divide-y divide-white/10"></div>
          </div>
        `;
      }

      if (profile.albums.length) {
        html += `
          <div class="space-y-2.5">
            <h2 class="text-base font-bold text-white">Albums & EPs (${profile.albums.length})</h2>
            <div class="grid grid-cols-2 gap-3.5">
              ${profile.albums.map((al, idx) => `
                <div data-rel-kind="albums" data-rel-idx="${idx}" class="artist-release-card space-y-1.5 cursor-pointer active:opacity-75 transition">
                  <div class="relative aspect-square w-full rounded-xl overflow-hidden bg-zinc-900 border border-white/10 shadow-md">
                    <img src="${al.cover}" alt="" class="w-full h-full object-cover" loading="lazy" />
                    <span class="absolute top-2 right-2 px-1.5 py-0.5 rounded bg-black/75 backdrop-blur-md text-[9px] font-bold uppercase text-white border border-white/10">${escapeHtml(al.type)}</span>
                  </div>
                  <div>
                    <p class="text-[13px] font-semibold text-white truncate">${escapeHtml(al.title)}</p>
                    <p class="text-[11px] text-zinc-400 truncate">${escapeHtml(al.releaseYear)} • ${al.trackCount} ${al.trackCount === 1 ? 'track' : 'tracks'}</p>
                  </div>
                </div>
              `).join('')}
            </div>
          </div>
        `;
      }

      if (profile.singles.length) {
        html += `
          <div class="space-y-2.5">
            <h2 class="text-base font-bold text-white">Singles (${profile.singles.length})</h2>
            <div class="grid grid-cols-2 gap-3.5">
              ${profile.singles.map((sg, idx) => `
                <div data-rel-kind="singles" data-rel-idx="${idx}" class="artist-release-card space-y-1.5 cursor-pointer active:opacity-75 transition">
                  <div class="relative aspect-square w-full rounded-xl overflow-hidden bg-zinc-900 border border-white/10 shadow-md">
                    <img src="${sg.cover}" alt="" class="w-full h-full object-cover" loading="lazy" />
                    <span class="absolute top-2 right-2 px-1.5 py-0.5 rounded bg-black/75 backdrop-blur-md text-[9px] font-bold uppercase text-zinc-300 border border-white/10">Single</span>
                  </div>
                  <div>
                    <p class="text-[13px] font-semibold text-white truncate">${escapeHtml(sg.title)}</p>
                    <p class="text-[11px] text-zinc-400 truncate">${escapeHtml(sg.releaseYear)} • ${sg.trackCount} ${sg.trackCount === 1 ? 'track' : 'tracks'}</p>
                  </div>
                </div>
              `).join('')}
            </div>
          </div>
        `;
      }

      bodyEl.innerHTML = html;

      if (profile.topSongs.length) {
        renderTrackRows(document.getElementById('artist-top-songs'), profile.topSongs.slice(0, 8));
        document.getElementById('btn-artist-play-top').addEventListener('click', () => {
          playTrackFromList(profile.topSongs, 0);
        });
      }

      bodyEl.querySelectorAll('.artist-release-card').forEach((card) => {
        card.addEventListener('click', () => {
          const kind = card.dataset.relKind;
          const release = profile[kind]?.[parseInt(card.dataset.relIdx, 10)];
          if (release) openAlbumDetail(release, profile);
        });
      });
    } catch (_) {
      bodyEl.innerHTML = '<p class="text-sm text-zinc-400 text-center py-16">Unable to load artist profile right now.</p>';
    }
  }

  async function openAlbumDetail(release, parentProfile) {
    ensureArtistModal();
    const bodyEl = document.getElementById('artist-modal-body');
    const headerTitleEl = document.getElementById('artist-modal-header-title');

    headerTitleEl.textContent = release.title;
    bodyEl.innerHTML = `
      <div class="flex flex-col items-center justify-center py-20 space-y-3">
        <div class="w-8 h-8 border-2 border-[#fa243c] border-t-transparent rounded-full animate-spin"></div>
        <p class="text-sm text-zinc-400 font-medium">Loading ${escapeHtml(release.title)}...</p>
      </div>
    `;

    const tracks = await fetchAlbumTracks(release.collectionId);
    bodyEl.innerHTML = `
      <div class="space-y-4">
        ${parentProfile ? `
          <button id="btn-back-to-artist" class="inline-flex items-center gap-1 text-xs font-semibold text-zinc-400 hover:text-white">
            ← Back to ${escapeHtml(parentProfile.name)}
          </button>
        ` : ''}
        <div class="flex items-center gap-4 bg-zinc-900/90 border border-white/10 rounded-2xl p-4">
          <img src="${release.cover}" alt="" class="w-24 h-24 rounded-xl object-cover shadow-lg flex-shrink-0" />
          <div class="min-w-0 flex-1 space-y-1">
            <span class="px-2 py-0.5 rounded bg-white/10 text-[10px] font-bold uppercase text-zinc-300">${escapeHtml(release.type)} • ${escapeHtml(release.releaseYear)}</span>
            <h2 class="text-lg font-extrabold text-white leading-tight line-clamp-2">${escapeHtml(release.title)}</h2>
            <p class="text-xs text-zinc-400 truncate">${escapeHtml(release.artist)}</p>
            ${tracks.length ? `<button id="btn-play-album-all" class="mt-1 px-4 py-1.5 rounded-full bg-[#fa243c] text-white text-xs font-bold active:opacity-80">Play ${escapeHtml(release.type)}</button>` : ''}
          </div>
        </div>
        <div id="album-tracks-list" class="divide-y divide-white/10"></div>
      </div>
    `;

    if (parentProfile) {
      document.getElementById('btn-back-to-artist').addEventListener('click', () => {
        openArtistProfile(parentProfile.name);
      });
    }

    if (tracks.length) {
      renderTrackRows(document.getElementById('album-tracks-list'), tracks);
      document.getElementById('btn-play-album-all').addEventListener('click', () => {
        playTrackFromList(tracks, 0);
      });
    } else {
      document.getElementById('album-tracks-list').innerHTML =
        '<p class="text-xs text-zinc-500 text-center py-8">No tracks listed for this release.</p>';
    }
  }

  // ==========================================
  // 5. DUAL SEARCH WITH "SHOW MORE" PAGINATION
  // ==========================================
  function updateFilterPillsUI() {
    document.querySelectorAll('.filter-pill').forEach((btn) => {
      const active = btn.dataset.filter === state.searchFilter;
      btn.className = active
        ? 'filter-pill px-3.5 py-1.5 rounded-full text-xs font-semibold bg-[#fa243c] text-white transition flex-shrink-0'
        : 'filter-pill px-3.5 py-1.5 rounded-full text-xs font-semibold bg-zinc-900 text-zinc-300 border border-white/10 transition flex-shrink-0';
    });
  }

  function renderDualSearchResults() {
    const resultsEl = document.getElementById('search-results');
    const statusEl = document.getElementById('search-status');
    const { official, youtube } = state.searchResultsData;

    const showOfficial = state.searchFilter === 'all' || state.searchFilter === 'official';
    const showYoutube = state.searchFilter === 'all' || state.searchFilter === 'youtube';

    const allOfficial = showOfficial ? official : [];
    const allYoutube = showYoutube ? youtube : [];

    const visibleOfficial = allOfficial.slice(0, state.officialVisibleCount);
    const visibleYoutube = allYoutube.slice(0, state.youtubeVisibleCount);

    if (!visibleOfficial.length && !visibleYoutube.length) {
      statusEl.textContent = 'No results found for this filter. Try switching to "All" or another query.';
      statusEl.classList.remove('hidden');
      resultsEl.innerHTML = '';
      return;
    }

    statusEl.classList.add('hidden');
    let html = '';

    if (visibleOfficial.length) {
      const topArtist = visibleOfficial[0].artist.split(/,|&|\bfeat\.?\b|\bft\.?\b/i)[0].trim();
      const remainingOfficial = allOfficial.length - visibleOfficial.length;
      html += `
        <div class="space-y-2 pb-4">
          <button id="btn-open-top-artist" data-artist="${escapeHtml(topArtist)}" class="w-full flex items-center justify-between p-3 rounded-2xl bg-zinc-900/90 border border-white/10 active:bg-white/10 transition text-left">
            <div class="flex items-center gap-3 min-w-0">
              <img src="${visibleOfficial[0].cover || FALLBACK_COVER}" alt="" class="w-11 h-11 rounded-full object-cover border border-white/15 flex-shrink-0" />
              <div class="min-w-0">
                <p class="text-[10px] font-bold uppercase tracking-wider text-[#fa243c]">Artist Discography</p>
                <p class="text-sm font-bold text-white truncate">${escapeHtml(topArtist)}</p>
              </div>
            </div>
            <span class="text-xs font-semibold text-zinc-400 flex-shrink-0">Albums & Singles →</span>
          </button>

          <div class="flex items-center justify-between pt-1">
            <h2 class="text-base font-bold tracking-tight text-white">Official Music (${allOfficial.length})</h2>
            <span class="px-2 py-0.5 rounded bg-white/10 text-[10px] font-bold tracking-wider text-emerald-400">320KBPS AAC • LOCK-SCREEN</span>
          </div>
          <div id="search-sec-official" class="divide-y divide-white/10"></div>
          ${remainingOfficial > 0 ? `
            <button id="btn-show-more-official" class="w-full mt-2 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs font-bold text-white active:scale-[0.99] transition">
              Show More Songs (${remainingOfficial} more)
            </button>
          ` : ''}
        </div>
      `;
    }

    if (visibleYoutube.length) {
      const remainingYoutube = allYoutube.length - visibleYoutube.length;
      html += `
        <div class="space-y-2">
          <div class="flex items-center justify-between">
            <h2 class="text-base font-bold tracking-tight text-white">YouTube Audio — Live & Covers</h2>
            <span class="px-2 py-0.5 rounded bg-emerald-500/15 text-[10px] font-bold tracking-wider text-emerald-400">M4A BACKGROUND</span>
          </div>
          <div id="search-sec-youtube" class="divide-y divide-white/10"></div>
          ${remainingYoutube > 0 ? `
            <button id="btn-show-more-youtube" class="w-full mt-2 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs font-bold text-white active:scale-[0.99] transition">
              Show More YouTube Results (${remainingYoutube} more)
            </button>
          ` : ''}
        </div>
      `;
    }

    resultsEl.innerHTML = html;

    const artistBannerBtn = document.getElementById('btn-open-top-artist');
    if (artistBannerBtn) {
      artistBannerBtn.addEventListener('click', () => {
        openArtistProfile(artistBannerBtn.dataset.artist);
      });
    }

    if (visibleOfficial.length) {
      renderTrackRows(document.getElementById('search-sec-official'), visibleOfficial, -1, allOfficial);
      const moreOffBtn = document.getElementById('btn-show-more-official');
      if (moreOffBtn) {
        moreOffBtn.addEventListener('click', () => {
          state.officialVisibleCount += 15;
          renderDualSearchResults();
        });
      }
    }

    if (visibleYoutube.length) {
      renderTrackRows(document.getElementById('search-sec-youtube'), visibleYoutube, -1, allYoutube);
      const moreYtBtn = document.getElementById('btn-show-more-youtube');
      if (moreYtBtn) {
        moreYtBtn.addEventListener('click', () => {
          state.youtubeVisibleCount += 8;
          renderDualSearchResults();
        });
      }
    }
  }

  async function handleSearch(query) {
    const statusEl = document.getElementById('search-status');
    const resultsEl = document.getElementById('search-results');
    const browseEl = document.getElementById('browse-categories');
    const pillsEl = document.getElementById('search-filter-pills');
    const cancelBtn = document.getElementById('btn-search-cancel');

    state.officialVisibleCount = 15;
    state.youtubeVisibleCount = 8;

    if (!query.trim()) {
      state.searchResultsData = { official: [], youtube: [] };
      resultsEl.innerHTML = '';
      statusEl.classList.add('hidden');
      pillsEl.classList.add('hidden');
      browseEl.classList.remove('hidden');
      cancelBtn.classList.add('hidden');
      return;
    }

    browseEl.classList.add('hidden');
    cancelBtn.classList.remove('hidden');
    pillsEl.classList.remove('hidden');
    updateFilterPillsUI();

    statusEl.textContent = `Searching Official & YouTube Audio for "${query}"...`;
    statusEl.classList.remove('hidden');

    ensureYtPlayer();

    if (state.enginePref === 'youtube') {
      const ytOnly = await searchTracks(query, 'youtube', state.ytApiKey);
      state.searchResultsData = { official: [], youtube: ytOnly };
    } else {
      state.searchResultsData = await searchDualCatalog(query, state.ytApiKey);
    }

    renderDualSearchResults();
  }

  // ==========================================
  // 6. PLAYBACK & LOCK-SCREEN MEDIA SESSION
  // ==========================================
  function playAudioUrlWithTimeout(url, timeoutMs = 4500) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          cleanup();
          reject(new Error('Audio stream timed out'));
        }
      }, timeoutMs);

      function cleanup() {
        clearTimeout(timer);
        audio.removeEventListener('playing', onPlaying);
        audio.removeEventListener('error', onError);
      }

      function onPlaying() {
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
          reject(new Error('Audio element load error'));
        }
      }

      audio.loop = false;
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

  async function playTrackFromList(list, index) {
    activateIosPlaybackSession();
    state.queue = [...list];
    state.currentIndex = index;
    await startCurrentTrack();
  }

  async function startYoutubeFallbackIframe(track, badgeEl) {
    audio.loop = false;
    audio.pause();
    audio.removeAttribute('src');
    state.activeEngine = 'youtube';
    syncStageVisibility();
    badgeEl.textContent = 'YOUTUBE (TAP VIDEO FOR PiP)';

    if (state.ytReady && state.ytPlayer) {
      state.ytPlayer.setVolume(Math.round(audio.volume * 100));
      state.ytPlayer.loadVideoById(track.id);
    } else {
      state.ytPendingId = track.id;
      await ensureYtPlayer();
    }
  }

  async function startCurrentTrack() {
    const track = state.queue[state.currentIndex];
    if (!track) return;

    const attemptId = ++state.playAttemptId;
    activateIosPlaybackSession();
    stopYtProgressLoop();
    setupMediaSession(track);
    updatePlayerUI(track);
    renderSheetQueue();
    updateOffsetLabel(track);
    loadTrackLyrics(track);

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
      if (state.ytReady && state.ytPlayer?.stopVideo) {
        try { state.ytPlayer.stopVideo(); } catch (_) {}
      }
      state.activeEngine = 'audio';
      syncStageVisibility();

      if (track.isLocal || (track.source === 'saavn' && track.streamUrl)) {
        badgeEl.textContent = track.isLocal ? 'LOSSLESS • LOCAL' : '320KBPS AAC • LOCK-SCREEN';
        await playAudioUrlWithTimeout(track.isLocal ? track.localUrl : track.streamUrl, 7000);
      } else if (track.source === 'youtube') {
        badgeEl.textContent = 'EXTRACTING M4A...';
        audio.loop = true;
        audio.src = SILENT_WAV;
        await audio.play().catch(() => {});

        const resolvedUrl = await resolveBestYoutubeAudioUrl(track.id);
        if (attemptId !== state.playAttemptId) return;

        await playAudioUrlWithTimeout(resolvedUrl || `/api/yt-stream?id=${encodeURIComponent(track.id)}`, 8000);
        if (attemptId === state.playAttemptId && state.activeEngine === 'audio') {
          badgeEl.textContent = 'YT M4A • LOCK-SCREEN';
        }
      } else {
        // Official catalog track (itunes-song-* / deezer-*)
        badgeEl.textContent = 'RESOLVING OFFICIAL AUDIO...';
        audio.loop = true;
        audio.src = SILENT_WAV;
        await audio.play().catch(() => {});

        const params = new URLSearchParams({
          title: track.title || '',
          artist: track.artist || '',
          q: `${track.title} ${track.artist}`.trim()
        });

        let candidateUrls = [];
        try {
          const res = await fetch(`/api/resolve-audio?${params.toString()}`);
          if (res.ok) {
            const data = await res.json();
            if (Array.isArray(data.urls)) candidateUrls = data.urls;
          }
        } catch (_) {}

        // Save first YouTube video ID from resolved candidates for guaranteed fallback
        for (const u of candidateUrls) {
          const m = u.match(/[?&]id=([a-zA-Z0-9_-]{11})/);
          if (m && m[1]) {
            track._resolvedYtId = m[1];
            break;
          }
        }

        // Browser-side backup search if /api/resolve-audio returned nothing
        if (!candidateUrls.length) {
          const ytMatches = await searchTracks(`${track.title} ${track.artist} official audio`, 'youtube', state.ytApiKey);
          if (ytMatches && ytMatches.length) {
            track._resolvedYtId = ytMatches[0].id;
            candidateUrls = ytMatches.slice(0, 3).map((v) => `/api/yt-stream?id=${encodeURIComponent(v.id)}`);
          }
        }

        if (attemptId !== state.playAttemptId) return;

        let started = false;
        for (let i = 0; i < candidateUrls.length; i++) {
          if (attemptId !== state.playAttemptId) return;
          const rawUrl = candidateUrls[i];
          // Route external direct audio URLs through /api/audio-proxy to avoid iOS Safari CORS/Range blocks
          const streamUrl = rawUrl.startsWith('/') || rawUrl.startsWith(window.location.origin)
            ? rawUrl
            : `/api/audio-proxy?u=${encodeURIComponent(rawUrl)}`;

          try {
            await playAudioUrlWithTimeout(streamUrl, i === 0 ? 8000 : 5000);
            started = true;
            break;
          } catch (_) {}
        }

        if (!started) {
          throw new Error('All official audio streams busy');
        }

        if (attemptId === state.playAttemptId && state.activeEngine === 'audio') {
          badgeEl.textContent = 'FULL AUDIO • LOCK-SCREEN';
        }
      }

      if (attemptId !== state.playAttemptId) return;
      state.isPlaying = true;
      updatePlayStateUI();
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
    } catch (_) {
      if (attemptId !== state.playAttemptId) return;
      const fallbackYtId = track._resolvedYtId || (track.source === 'youtube' ? track.id : null);
      if (fallbackYtId) {
        await startYoutubeFallbackIframe({ ...track, id: fallbackYtId }, badgeEl);
        state.isPlaying = true;
        updatePlayStateUI();
      } else {
        showToast('Stream unavailable—try YouTube Audio tab');
        state.isPlaying = false;
        updatePlayStateUI();
      }
    }
  }

  function togglePlay() {
    const track = state.queue[state.currentIndex];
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

  function seekToPercent(pct) {
    if (state.activeEngine === 'youtube' && state.ytReady) {
      const dur = state.ytPlayer.getDuration?.() || 0;
      if (dur) state.ytPlayer.seekTo((pct / 100) * dur, true);
    } else if (audio.duration) {
      audio.currentTime = (pct / 100) * audio.duration;
      syncMediaSessionPosition();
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

  function syncMediaSessionPosition() {
    if (!('mediaSession' in navigator) || state.activeEngine !== 'audio') return;
    const dur = audio.duration;
    const cur = audio.currentTime;
    if (Number.isFinite(dur) && dur > 0 && cur >= 0 && cur <= dur) {
      try {
        navigator.mediaSession.setPositionState({
          duration: dur,
          playbackRate: audio.paused ? 0 : 1,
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
    syncLyricsHighlight(cur);
  }

  function startYtProgressLoop() {
    stopYtProgressLoop();
    state.ytTimer = setInterval(() => {
      if (state.activeEngine === 'youtube' && state.ytReady) {
        updateProgressBar(state.ytPlayer.getCurrentTime?.() || 0, state.ytPlayer.getDuration?.() || 0);
      }
    }, 250);
  }

  function stopYtProgressLoop() {
    if (state.ytTimer) { clearInterval(state.ytTimer); state.ytTimer = null; }
  }

  audio.addEventListener('loadedmetadata', syncMediaSessionPosition);
  audio.addEventListener('seeked', syncMediaSessionPosition);
  audio.addEventListener('play', () => {
    if (state.activeEngine === 'audio' && audio.src !== SILENT_WAV) {
      state.isPlaying = true;
      updatePlayStateUI();
      const track = state.queue[state.currentIndex];
      if (track?.source === 'youtube') {
        document.getElementById('audio-badge').textContent = 'YT M4A • LOCK-SCREEN';
      }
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
    if (state.activeEngine === 'audio' && audio.src !== SILENT_WAV) playNext();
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
      album: track.source === 'youtube' ? 'ByteMusic • YouTube Audio' : 'ByteMusic',
      artwork: track.cover ? [
        { src: track.cover, sizes: '512x512', type: 'image/jpeg' }
      ] : []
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
      if (d.seekTime != null && state.activeEngine === 'audio') {
        audio.currentTime = d.seekTime;
        syncMediaSessionPosition();
      }
    });
  }

  // ==========================================
  // 7. FLOATING PICTURE-IN-PICTURE
  // ==========================================
  function renderPipFrame() {
    if (!state.pipCanvas) return;
    const ctx = state.pipCanvas.getContext('2d');
    const w = 512, h = 512;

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

    const track = state.queue[state.currentIndex];
    if (track) {
      const activeLyric = state.activeLyricIdx >= 0 && state.lyrics[state.activeLyricIdx]
        ? state.lyrics[state.activeLyricIdx].text
        : '';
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

      const cur = state.activeEngine === 'youtube' ? (state.ytPlayer?.getCurrentTime?.() || 0) : audio.currentTime;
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
      showToast('Tap the YouTube video screen to enter YouTube PiP');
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
      showToast('Floating PiP is not supported in this view');
    }
  }

  pipVideo.addEventListener('leavepictureinpicture', cleanupPip);
  pipVideo.addEventListener('webkitpresentationmodechanged', () => {
    if (pipVideo.webkitPresentationMode !== 'picture-in-picture') {
      cleanupPip();
    }
  });

  // ==========================================
  // 8. FLUID MESH COLOR & COVER HELPERS
  // ==========================================
  function applyCoverImages(coverUrl) {
    const src = coverUrl || FALLBACK_COVER;
    document.getElementById('mini-cover').src = src;
    document.getElementById('sheet-cover').src = src;
    document.getElementById('compact-cover').src = src;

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
  }

  // ==========================================
  // 9. SYNCED LYRICS UI, OFFSET & MANUAL MATCH
  // ==========================================
  function getTrackOffset(track) {
    if (!track) return 0;
    return Number(state.lyricOffsets[track.id] || 0);
  }

  function updateOffsetLabel(track) {
    const val = getTrackOffset(track);
    const sign = val > 0 ? '+' : '';
    document.getElementById('btn-offset-reset').textContent = `${sign}${val.toFixed(1)}s`;
  }

  function adjustTrackOffset(delta) {
    const track = state.queue[state.currentIndex];
    if (!track) return;
    const nextVal = delta === 0 ? 0 : Math.round((getTrackOffset(track) + delta) * 10) / 10;
    state.lyricOffsets[track.id] = nextVal;
    localStorage.setItem('bytemusic_lyric_offsets', JSON.stringify(state.lyricOffsets));
    updateOffsetLabel(track);
    state.activeLyricIdx = -1;
    const cur = state.activeEngine === 'youtube' ? (state.ytPlayer?.getCurrentTime?.() || 0) : audio.currentTime;
    syncLyricsHighlight(cur);
  }

  function renderSyncedLines(lines) {
    const container = document.getElementById('lyrics-scroll-area');
    state.lyrics = lines;
    state.activeLyricIdx = -1;

    container.innerHTML = state.lyrics.map((line, idx) => {
      const content = line.isInterlude
        ? '<span class="interlude-dot"></span><span class="interlude-dot"></span><span class="interlude-dot"></span>'
        : escapeHtml(line.text);
      return `
        <p data-idx="${idx}" data-time="${line.time}"
           class="lyric-line text-[26px] sm:text-3xl font-bold cursor-pointer leading-tight tracking-tight">
          ${content}
        </p>
      `;
    }).join('') + '<div class="h-36"></div>';

    container.querySelectorAll('.lyric-line').forEach((el) => {
      el.addEventListener('click', () => {
        const track = state.queue[state.currentIndex];
        const targetSec = Math.max(0, parseFloat(el.dataset.time) - getTrackOffset(track));
        if (state.activeEngine === 'youtube' && state.ytReady) {
          state.ytPlayer.seekTo(targetSec, true);
          state.ytPlayer.playVideo();
        } else {
          audio.currentTime = targetSec;
          if (audio.paused) audio.play();
        }
      });
    });
  }

  async function loadTrackLyrics(track) {
    const container = document.getElementById('lyrics-scroll-area');
    state.lyrics = [];
    state.activeLyricIdx = -1;
    container.innerHTML = '<p class="text-white/50 text-lg font-bold text-center mt-24">Finding synced lyrics...</p>';

    try {
      const res = await fetchLyrics(track.title, track.artist, track.duration);
      if (res.type === 'synced') {
        renderSyncedLines(res.lines);
      } else {
        container.innerHTML = `<div class="space-y-5 text-white/85 text-2xl font-bold leading-snug whitespace-pre-line pb-24">${escapeHtml(res.text)}</div>`;
      }
    } catch (_) {
      container.innerHTML = '<p class="text-white/45 text-lg font-bold text-center mt-24">No lyrics found. Tap "Fix Sync / Match" above to search manually.</p>';
    }
  }

  function syncLyricsHighlight(rawTime) {
    if (!state.lyrics.length) return;
    const track = state.queue[state.currentIndex];
    const currentTime = rawTime + getTrackOffset(track);

    let idx = -1;
    for (let i = 0; i < state.lyrics.length; i++) {
      if (currentTime >= state.lyrics[i].time) idx = i;
      else break;
    }
    if (idx !== -1 && idx !== state.activeLyricIdx) {
      state.activeLyricIdx = idx;
      const lines = document.getElementById('lyrics-scroll-area').querySelectorAll('.lyric-line');
      lines.forEach((el, i) => {
        const dist = Math.abs(i - idx);
        el.classList.toggle('active', dist === 0);
        el.classList.toggle('near', dist === 1);
      });
      if (state.sheetMode === 'lyrics' && lines[idx]) {
        lines[idx].scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
  }

  async function openManualLyricsPicker() {
    const track = state.queue[state.currentIndex];
    const modal = document.getElementById('lyrics-picker-modal');
    const input = document.getElementById('lyrics-picker-input');
    const resultsEl = document.getElementById('lyrics-picker-results');

    modal.classList.remove('hidden');
    input.value = track ? `${track.title} ${track.artist}` : '';
    resultsEl.innerHTML = '<p class="text-zinc-400 py-4 text-center">Searching LRCLIB...</p>';

    const runPickerSearch = async (q) => {
      if (!q.trim()) return;
      const items = await searchLyricsCandidates(q);
      if (!items.length) {
        resultsEl.innerHTML = '<p class="text-zinc-400 py-4 text-center">No matching lyrics found.</p>';
        return;
      }
      resultsEl.innerHTML = items.map((item, idx) => `
        <button data-lrc-idx="${idx}" class="lrc-pick-row w-full py-2.5 text-left flex items-center justify-between gap-2 active:bg-white/5">
          <div class="min-w-0 flex-1">
            <p class="font-semibold text-white truncate">${escapeHtml(item.trackName)}</p>
            <p class="text-zinc-400 truncate">${escapeHtml(item.artistName)} • ${formatTime(item.duration)}</p>
          </div>
          <span class="px-2 py-0.5 rounded text-[10px] font-bold ${item.hasSynced ? 'bg-[#fa243c]/20 text-[#fa243c]' : 'bg-white/10 text-zinc-400'}">
            ${item.hasSynced ? 'SYNCED' : 'PLAIN'}
          </span>
        </button>
      `).join('');

      resultsEl.querySelectorAll('.lrc-pick-row').forEach((btn) => {
        btn.addEventListener('click', () => {
          const picked = items[parseInt(btn.dataset.lrcIdx, 10)];
          if (picked.hasSynced) {
            renderSyncedLines(parseLRC(picked.syncedLyrics));
          } else if (picked.plainLyrics) {
            state.lyrics = [];
            document.getElementById('lyrics-scroll-area').innerHTML = `<div class="space-y-5 text-white/85 text-2xl font-bold leading-snug whitespace-pre-line pb-24">${escapeHtml(picked.plainLyrics)}</div>`;
          }
          modal.classList.add('hidden');
          showToast('Lyrics updated');
        });
      });
    };

    runPickerSearch(input.value);
    input.oninput = () => {
      clearTimeout(input._t);
      input._t = setTimeout(() => runPickerSearch(input.value), 400);
    };
  }

  // ==========================================
  // 10. UI RENDERING & LISTS
  // ==========================================
  function updatePlayerUI(track) {
    document.getElementById('mini-player').classList.remove('hidden');
    document.getElementById('mini-title').textContent = track.title;
    document.getElementById('mini-artist').textContent = track.artist;

    const sheetArtistEl = document.getElementById('sheet-artist');
    sheetArtistEl.textContent = track.artist;
    sheetArtistEl.classList.add('underline', 'decoration-white/30', 'cursor-pointer');

    document.getElementById('sheet-title').textContent = track.title;
    document.getElementById('compact-title').textContent = track.title;
    document.getElementById('compact-artist').textContent = track.artist;

    applyCoverImages(track.cover);
    updateFavoriteButtons(track);
  }

  document.getElementById('sheet-artist').addEventListener('click', () => {
    const track = state.queue[state.currentIndex];
    if (track?.artist && !track.isLocal) {
      document.getElementById('player-sheet').classList.remove('open');
      openArtistProfile(track.artist);
    }
  });

  function updatePlayStateUI() {
    const pauseSvg = '<path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/>';
    const playSvg = '<path d="M8 5v14l11-7z"/>';
    document.getElementById('mini-play-icon').innerHTML = state.isPlaying ? pauseSvg : playSvg;
    document.getElementById('sheet-play-icon').innerHTML = state.isPlaying ? pauseSvg : playSvg;

    const artBox = document.getElementById('sheet-art-box');
    artBox.classList.toggle('playing', state.isPlaying);
    artBox.classList.toggle('paused', !state.isPlaying);
  }

  function syncStageVisibility() {
    const stageArt = document.getElementById('stage-art');
    const isArt = state.sheetMode === 'art';

    if (isArt) {
      stageArt.className = 'flex flex-col items-center justify-center h-full';
    } else if (state.activeEngine === 'youtube') {
      stageArt.className = 'opacity-0 pointer-events-none absolute inset-0 -z-10 flex flex-col items-center justify-center';
    } else {
      stageArt.className = 'hidden flex flex-col items-center justify-center h-full';
    }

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

  function isLiked(track) {
    return state.liked.some((t) => t.id === track.id);
  }

  function toggleFavoriteCurrent() {
    const track = state.queue[state.currentIndex];
    if (!track || track.isLocal) {
      if (track?.isLocal) showToast('Local files stay in Local Audio');
      return;
    }
    if (isLiked(track)) {
      state.liked = state.liked.filter((t) => t.id !== track.id);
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
    [document.getElementById('sheet-like'), document.getElementById('compact-like')].forEach((btn) => {
      const svg = btn.querySelector('svg');
      svg.setAttribute('fill', fav ? '#fa243c' : 'none');
      svg.setAttribute('stroke', fav ? '#fa243c' : 'currentColor');
    });
  }

  function saveToRecent(track) {
    if (track.isLocal) return;
    state.recent = [track, ...state.recent.filter((t) => t.id !== track.id)].slice(0, 12);
    localStorage.setItem('bytemusic_recent', JSON.stringify(state.recent));
    renderHomeRecent();
  }

  function renderTrackRows(container, tracks, activeIdx = -1, fullQueue = null) {
    if (!tracks.length) {
      container.innerHTML = '<p class="text-xs text-zinc-500 text-center py-8">No songs found.</p>';
      return;
    }
    const queueRef = fullQueue || tracks;
    container.innerHTML = tracks.map((t, idx) => `
      <div data-idx="${idx}" class="track-row flex items-center gap-3 py-2.5 active:bg-white/5 transition cursor-pointer">
        <div class="relative w-12 h-12 rounded-[8px] overflow-hidden bg-zinc-900 flex-shrink-0">
          <img src="${t.cover || FALLBACK_COVER}" alt="" class="w-full h-full object-cover" loading="lazy" />
          ${t.source === 'youtube' ? '<span class="absolute bottom-0.5 right-0.5 px-1 rounded bg-red-600/95 text-[8px] font-extrabold text-white tracking-tight">YT</span>' : ''}
        </div>
        <div class="min-w-0 flex-1">
          <p class="text-[15px] font-medium ${idx === activeIdx ? 'text-[#fa243c]' : 'text-white'} truncate">${escapeHtml(t.title)}</p>
          <p class="text-[13px] text-zinc-400 truncate">${escapeHtml(t.artist)}</p>
        </div>
        ${!t.isLocal ? `
          <button data-artist-idx="${idx}" title="View Artist" class="btn-row-artist p-2 text-zinc-500 hover:text-white active:scale-90 transition flex-shrink-0">
            <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z"/></svg>
          </button>
        ` : ''}
        <span class="text-xs text-zinc-500 tabular-nums">${t.duration ? formatTime(t.duration) : ''}</span>
      </div>
    `).join('');

    container.querySelectorAll('.track-row').forEach((row) => {
      row.addEventListener('click', (e) => {
        if (e.target.closest('.btn-row-artist')) return;
        playTrackFromList(queueRef, parseInt(row.dataset.idx, 10));
      });
    });

    container.querySelectorAll('.btn-row-artist').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const tr = tracks[parseInt(btn.dataset.artistIdx, 10)];
        if (tr?.artist) openArtistProfile(tr.artist);
      });
    });
  }

  function renderSquareGrid(container, tracks) {
    if (!tracks.length) {
      container.innerHTML = '<p class="col-span-2 text-xs text-zinc-500 text-center py-8">Favorite or play songs to fill your library.</p>';
      return;
    }
    container.innerHTML = tracks.map((t, idx) => `
      <div data-idx="${idx}" class="grid-card space-y-1.5 cursor-pointer active:opacity-75 transition">
        <div class="relative aspect-square w-full rounded-xl overflow-hidden bg-zinc-900 border border-white/10 shadow-md">
          <img src="${t.cover || FALLBACK_COVER}" alt="" class="w-full h-full object-cover" loading="lazy" />
          ${t.source === 'youtube' ? '<span class="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/75 backdrop-blur-md text-[9px] font-bold text-red-400 border border-white/10">YT AUDIO</span>' : ''}
        </div>
        <div>
          <p class="text-[13px] font-medium text-white truncate leading-tight">${escapeHtml(t.title)}</p>
          <p class="text-[12px] text-zinc-400 truncate leading-tight mt-0.5">${escapeHtml(t.artist)}</p>
        </div>
      </div>
    `).join('');

    container.querySelectorAll('.grid-card').forEach((card) => {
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
  // 11. NAVIGATION, MINI-PLAYER GESTURES & EVENTS
  // ==========================================
  function switchTab(tab) {
    document.querySelectorAll('.nav-btn').forEach((b) => {
      const active = b.dataset.tab === tab;
      b.classList.toggle('text-[#fa243c]', active);
      b.classList.toggle('text-zinc-500', !active);
    });
    ['home', 'search', 'library', 'local'].forEach((v) => {
      document.getElementById(`view-${v}`).classList.toggle('hidden', v !== tab);
    });
    if (tab === 'library') renderLibrary();
  }

  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  document.querySelectorAll('.cat-card').forEach((btn) => {
    btn.addEventListener('click', () => {
      const q = btn.dataset.q;
      switchTab('search');
      document.getElementById('search-input').value = q;
      handleSearch(q);
    });
  });

  document.querySelectorAll('.filter-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.searchFilter = btn.dataset.filter;
      updateFilterPillsUI();
      renderDualSearchResults();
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
  const miniPlayer = document.getElementById('mini-player');
  let miniStartX = 0, miniStartY = 0, miniDx = 0, miniDy = 0;

  miniPlayer.addEventListener('touchstart', (e) => {
    if (e.target.closest('button')) return;
    miniStartX = e.touches[0].clientX;
    miniStartY = e.touches[0].clientY;
    miniDx = 0;
    miniDy = 0;
    miniPlayer.style.transition = 'none';
  }, { passive: true });

  miniPlayer.addEventListener('touchmove', (e) => {
    if (!miniStartX && !miniStartY) return;
    miniDx = e.touches[0].clientX - miniStartX;
    miniDy = e.touches[0].clientY - miniStartY;
    if (Math.abs(miniDx) > Math.abs(miniDy)) {
      miniPlayer.style.transform = `translateX(${miniDx * 0.35}px)`;
    }
  }, { passive: true });

  miniPlayer.addEventListener('touchend', () => {
    miniPlayer.style.transition = '';
    miniPlayer.style.transform = '';
    if (!miniStartX && !miniStartY) return;

    if (Math.abs(miniDx) > 55 && Math.abs(miniDx) > Math.abs(miniDy)) {
      if (miniDx < 0) playNext();
      else playPrev();
    } else if (miniDy < -35 && Math.abs(miniDy) > Math.abs(miniDx)) {
      sheet.classList.add('open');
    } else if (Math.abs(miniDx) < 10 && Math.abs(miniDy) < 10) {
      sheet.classList.add('open');
    }
    miniStartX = 0;
    miniStartY = 0;
  });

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
  document.getElementById('btn-pip').addEventListener('click', toggleFloatingPiP);

  document.getElementById('btn-offset-minus').addEventListener('click', () => adjustTrackOffset(-0.5));
  document.getElementById('btn-offset-plus').addEventListener('click', () => adjustTrackOffset(0.5));
  document.getElementById('btn-offset-reset').addEventListener('click', () => adjustTrackOffset(0));
  document.getElementById('btn-lyrics-search').addEventListener('click', openManualLyricsPicker);
  document.getElementById('btn-close-lyrics-picker').addEventListener('click', () => {
    document.getElementById('lyrics-picker-modal').classList.add('hidden');
  });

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
    document.getElementById('yt-api-key-input').value = state.ytApiKey;
    document.getElementById('settings-modal').classList.remove('hidden');
  });
  document.getElementById('btn-close-settings').addEventListener('click', () => {
    state.enginePref = document.getElementById('engine-pref-select').value;
    state.ytApiKey = document.getElementById('yt-api-key-input').value.trim();
    localStorage.setItem('bytemusic_engine', state.enginePref);
    localStorage.setItem('bytemusic_yt_api_key', state.ytApiKey);
    document.getElementById('settings-modal').classList.add('hidden');
    showToast('Settings saved');
  });
  document.getElementById('btn-force-update').addEventListener('click', async () => {
    localStorage.setItem('bytemusic_engine', 'hybrid');
    localStorage.removeItem('bytemusic_top_picks');
    localStorage.removeItem('bytemusic_yt_search_cache_v1');
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    }
    location.reload();
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js?v=20').catch(() => {});
  }
  initTopPicks();
  renderHomeRecent();
  renderLibrary();
})();
