(() => {
  const {
    FALLBACK_COVER,
    fetchCuratedCategoryCards,
    fetchChartEntries,
    fetchArtistProfile,
    fetchAlbumTracks,
    searchDualCatalog,
    fetchYoutubeVideoDetails
  } = window.ByteAPI;

  const ByteLyrics = window.ByteLyrics;
  const BytePlayer = window.BytePlayer;
  const pState = BytePlayer.state;

  const uiState = {
    activeTab: 'home',
    previousView: 'home',
    searchFilter: 'all',
    searchResultsData: { pencari: [], licensed: [], youtube: [], videos: [] },
    curatedCards: JSON.parse(localStorage.getItem('bytemusic_curated_charts_v1') || '[]'),
    currentArtistData: null,
    currentAlbumTracks: [],
    activePlaylistView: null, // { type: 'chart' | 'custom', id, title, subtitle, cover, tracks }
    actionTargetTrack: null,
    playlistModalTrack: null
  };

  function showToast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.remove('opacity-0');
    clearTimeout(t._timer);
    t._timer = setTimeout(() => t.classList.add('opacity-0'), 3000);
  }

  BytePlayer.state.onToast = showToast;
  BytePlayer.state.onStateUpdate = () => {
    renderHomeRecent();
    renderLibrary();
    renderSheetQueue();
    if (uiState.activePlaylistView?.type === 'custom') {
      const updated = pState.playlists.find((p) => p.id === uiState.activePlaylistView.id);
      if (updated) openCustomPlaylistView(updated);
    }
  };

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function bindImageFallback(img) {
    if (img.dataset.fallbackBound) return;
    img.dataset.fallbackBound = 'true';
    img.addEventListener('error', () => {
      if (img.dataset.fallbackApplied) return;
      img.dataset.fallbackApplied = 'true';
      img.src = FALLBACK_COVER;
    });
  }

  async function showYoutubeDetails() {
    const track = BytePlayer.getCurrentTrack();
    if (!track || track.source !== 'youtube') {
      showToast('Play a YouTube video first');
      return;
    }

    const modal = document.getElementById('youtube-details-modal');
    const content = document.getElementById('youtube-details-content');
    modal.classList.remove('hidden');
    content.innerHTML = '<p>Loading YouTube details and comments…</p>';
    try {
      const details = await fetchYoutubeVideoDetails(track.id, pState.ytApiKey);
      const snippet = details.snippet;
      const published = snippet.publishedAt ? new Date(snippet.publishedAt).toLocaleDateString() : 'Unknown';
      const commentsHtml = details.comments.length
        ? details.comments.map((comment) => `
          <article class="rounded-xl bg-black/30 p-3 space-y-1">
            <div class="flex justify-between gap-2"><strong class="truncate">${escapeHtml(comment.author)}</strong><span class="text-zinc-500">${comment.likeCount.toLocaleString()} likes</span></div>
            <p class="whitespace-pre-wrap break-words">${escapeHtml(comment.text)}</p>
            <time class="text-[10px] text-zinc-500">${comment.publishedAt ? new Date(comment.publishedAt).toLocaleDateString() : ''}</time>
          </article>
        `).join('')
        : `<p class="text-zinc-500">${details.commentsUnavailable ? 'Comments are disabled, unavailable, or the API quota is exhausted.' : 'No public comments found.'}</p>`;
      content.innerHTML = `
        <div class="space-y-1">
          <h4 class="text-sm font-bold text-white">${escapeHtml(snippet.title || track.title)}</h4>
          <p>${escapeHtml(snippet.channelTitle || track.artist)} · ${published}</p>
          <p>${Number(details.statistics.viewCount || 0).toLocaleString()} views · ${Number(details.statistics.likeCount || 0).toLocaleString()} likes</p>
          <p class="max-h-28 overflow-y-auto whitespace-pre-wrap text-zinc-400">${escapeHtml(snippet.description || 'No description')}</p>
          <a class="inline-block text-[#fa243c] underline" target="_blank" rel="noopener noreferrer" href="https://www.youtube.com/watch?v=${encodeURIComponent(track.id)}">Open on YouTube</a>
        </div>
        <h4 class="pt-2 border-t border-white/10 font-bold text-white">Top comments</h4>
        ${commentsHtml}
      `;
    } catch (error) {
      content.innerHTML = `<p class="text-rose-300">${escapeHtml(error.message || 'Unable to load YouTube details.')}</p><p class="text-zinc-500">A valid YouTube Data API v3 key is required. Add one in Settings; comments may also be disabled by the video owner.</p>`;
    }
  }

  // ==========================================
  // 1. NAVIGATION & VIEW ROUTING
  // ==========================================
  function hideAllViews() {
    ['home', 'library', 'playlist', 'artist', 'album'].forEach((v) => {
      document.getElementById(`view-${v}`).classList.add('hidden');
    });
  }

  function switchTab(tab) {
    uiState.activeTab = tab;
    uiState.previousView = tab;
    document.querySelectorAll('.nav-btn').forEach((b) => {
      const active = b.dataset.tab === tab;
      b.classList.toggle('text-[#fa243c]', active);
      b.classList.toggle('text-zinc-500', !active);
    });
    hideAllViews();
    document.getElementById(`view-${tab}`).classList.remove('hidden');
    document.getElementById('app-scroll').scrollTop = 0;
    if (tab === 'library') renderLibrary();
  }

  // ==========================================
  // 2. CURATED CHART CARDS & PLAYLIST VIEW
  // ==========================================
  function renderCuratedCards(cards) {
    const listEl = document.getElementById('home-picks-list');
    if (!cards?.length) return;
    listEl.innerHTML = cards
      .map(
        (c, idx) => `
        <div data-chart-idx="${idx}" class="chart-card relative flex-shrink-0 w-60 h-72 rounded-2xl overflow-hidden bg-gradient-to-br ${c.gradient || 'from-[#fa243c] to-zinc-900'} border border-white/10 flex flex-col justify-between p-4 shadow-xl cursor-pointer active:scale-[0.98] transition">
          <img src="${c.cover || FALLBACK_COVER}" alt="${escapeHtml(c.title)}" class="absolute inset-0 w-full h-full object-cover" loading="lazy" />
          <div class="absolute inset-0 bg-gradient-to-t from-black/95 via-black/35 to-black/25"></div>

          <div class="relative z-10 flex items-center justify-between">
            <span class="px-2.5 py-1 rounded-full bg-black/55 backdrop-blur-md text-[10px] font-bold uppercase tracking-widest text-white/95 border border-white/10">${escapeHtml(c.tag)}</span>
            <button data-chart-play="${idx}" aria-label="Play ${escapeHtml(c.title)}" class="w-9 h-9 rounded-full bg-[#fa243c] text-white flex items-center justify-center shadow-lg active:scale-90 transition">
              <svg class="w-4 h-4 ml-0.5" fill="currentColor" viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>
            </button>
          </div>

          <div class="relative z-10 space-y-1">
            <h3 class="text-xl font-extrabold leading-tight text-white drop-shadow">${escapeHtml(c.title)}</h3>
            <p class="text-xs text-white/80 line-clamp-1">${escapeHtml(c.featuredTrack || c.subtitle)}</p>
          </div>
        </div>
      `
      )
      .join('');

    listEl.querySelectorAll('.chart-card').forEach((card) => {
      card.addEventListener('click', (e) => {
        if (e.target.closest('[data-chart-play]')) return;
        const chart = cards[parseInt(card.dataset.chartIdx, 10)];
        if (chart) openChartPlaylistView(chart);
      });
    });

    listEl.querySelectorAll('[data-chart-play]').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const chart = cards[parseInt(btn.dataset.chartPlay, 10)];
        if (!chart) return;
        BytePlayer.primeAudioGesture();
        showToast(`Playing ${chart.title}...`);
        const tracks = chart.tracks?.length ? chart.tracks : await fetchChartEntries(chart.feedUrl);
        if (tracks.length) {
          BytePlayer.playTrackFromList(tracks, 0);
        } else {
          showToast('Chart unavailable right now');
        }
      });
    });
  }

  async function initCuratedCharts(force = false) {
    if (!force && uiState.curatedCards.length) renderCuratedCards(uiState.curatedCards);
    const fresh = await fetchCuratedCategoryCards();
    if (fresh.length) {
      uiState.curatedCards = fresh;
      localStorage.setItem('bytemusic_curated_charts_v1', JSON.stringify(fresh));
      renderCuratedCards(fresh);
    }
  }

  async function openChartPlaylistView(chart) {
    uiState.previousView = 'home';
    hideAllViews();
    document.getElementById('view-playlist').classList.remove('hidden');
    document.getElementById('app-scroll').scrollTop = 0;

    document.getElementById('playlist-badge').textContent = chart.tag || 'Live Chart';
    document.getElementById('btn-delete-playlist').classList.add('hidden');
    document.getElementById('playlist-detail-cover').src = chart.cover || FALLBACK_COVER;
    document.getElementById('playlist-detail-title').textContent = chart.title;
    document.getElementById('playlist-detail-subtitle').textContent = chart.subtitle;

    const listEl = document.getElementById('playlist-tracks-list');
    let tracks = chart.tracks || [];
    if (!tracks.length) {
      listEl.innerHTML = '<p class="text-xs text-zinc-400 text-center py-8">Loading chart tracks...</p>';
      tracks = await fetchChartEntries(chart.feedUrl);
      chart.tracks = tracks;
    }

    uiState.activePlaylistView = {
      type: 'chart',
      id: chart.id,
      title: chart.title,
      tracks
    };
    renderTrackRows(listEl, tracks);
  }

  function openCustomPlaylistView(playlist) {
    uiState.previousView = 'library';
    hideAllViews();
    document.getElementById('view-playlist').classList.remove('hidden');
    document.getElementById('app-scroll').scrollTop = 0;

    const cover = playlist.tracks[0]?.cover || FALLBACK_COVER;
    document.getElementById('playlist-badge').textContent = 'Custom Playlist';
    document.getElementById('btn-delete-playlist').classList.remove('hidden');
    document.getElementById('playlist-detail-cover').src = cover;
    document.getElementById('playlist-detail-title').textContent = playlist.name;
    document.getElementById('playlist-detail-subtitle').textContent = `${playlist.tracks.length} song${playlist.tracks.length === 1 ? '' : 's'}`;

    uiState.activePlaylistView = {
      type: 'custom',
      id: playlist.id,
      title: playlist.name,
      tracks: playlist.tracks
    };

    const listEl = document.getElementById('playlist-tracks-list');
    if (!playlist.tracks.length) {
      listEl.innerHTML = '<p class="text-xs text-zinc-500 text-center py-8">No songs in this playlist yet. Tap ••• on any song to add it here.</p>';
      return;
    }
    renderTrackRows(listEl, playlist.tracks, -1, false, playlist.id);
  }

  // ==========================================
  // 3. CLICKABLE ARTIST PROFILE & ALBUM VIEWS
  // ==========================================
  let artistRequestId = 0;
  async function openArtistPage(artistName) {
    const requestId = ++artistRequestId;
    if (!artistName || artistName === '—' || artistName === 'YouTube') return;

    document.getElementById('player-sheet').classList.remove('open');
    document.getElementById('track-action-modal').classList.add('hidden');

    const currentVisible = ['home', 'library', 'playlist', 'album'].find(
      (v) => !document.getElementById(`view-${v}`).classList.contains('hidden')
    );
    if (currentVisible) uiState.previousView = currentVisible;

    hideAllViews();
    document.getElementById('view-artist').classList.remove('hidden');
    document.getElementById('app-scroll').scrollTop = 0;

    const cleanName = artistName.split(/,|&|\bfeat\.?\b|\bft\.?\b/i)[0].replace(/- Topic/i, '').trim();
    document.getElementById('artist-page-name').textContent = cleanName;
    document.getElementById('artist-genre-tag').textContent = 'Artist';
    document.getElementById('artist-hero-img').dataset.fallbackApplied = '';
    document.getElementById('artist-hero-img').src = FALLBACK_COVER;
    bindImageFallback(document.getElementById('artist-hero-img'));
    document.getElementById('artist-loading').classList.remove('hidden');
    document.getElementById('artist-content').classList.add('hidden');

    const profile = await fetchArtistProfile(cleanName);
    if (requestId !== artistRequestId) return;
    uiState.currentArtistData = profile;

    document.getElementById('artist-page-name').textContent = profile.name;
    document.getElementById('artist-genre-tag').textContent = profile.genre;
    document.getElementById('artist-hero-img').dataset.fallbackApplied = '';
    document.getElementById('artist-hero-img').src = profile.heroCover;
    document.getElementById('artist-loading').classList.add('hidden');
    document.getElementById('artist-content').classList.remove('hidden');

    renderTrackRows(document.getElementById('artist-top-songs'), profile.topSongs);

    const albumsEl = document.getElementById('artist-albums-grid');
    if (!profile.albums.length) {
      albumsEl.innerHTML = '<p class="col-span-2 text-xs text-zinc-500 py-4">No albums or singles listed.</p>';
    } else {
      albumsEl.innerHTML = profile.albums
        .map(
          (al, idx) => `
          <div data-album-idx="${idx}" class="artist-album-card space-y-1.5 cursor-pointer active:opacity-75 transition">
            <div class="relative aspect-square w-full rounded-xl overflow-hidden bg-zinc-900 border border-white/10 shadow-md">
              <img src="${al.cover}" alt="" class="w-full h-full object-cover" loading="lazy" />
              <span class="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/75 backdrop-blur-md text-[9px] font-bold uppercase text-white/90 border border-white/10">
                ${escapeHtml(al.type)}
              </span>
            </div>
            <div>
              <p class="text-[13px] font-semibold text-white truncate leading-tight">${escapeHtml(al.title)}</p>
              <p class="text-[11px] text-zinc-400 truncate mt-0.5">${escapeHtml(al.releaseYear)} • ${al.trackCount} track${al.trackCount > 1 ? 's' : ''}</p>
            </div>
          </div>
        `
        )
        .join('');

      albumsEl.querySelectorAll('.artist-album-card').forEach((card) => {
        bindImageFallback(card.querySelector('img'));
        card.addEventListener('click', () => {
          const album = profile.albums[parseInt(card.dataset.albumIdx, 10)];
          if (album) openAlbumDetail(album);
        });
      });
    }
  }

  let albumRequestId = 0;
  async function openAlbumDetail(album) {
    const requestId = ++albumRequestId;
    hideAllViews();
    document.getElementById('view-album').classList.remove('hidden');
    document.getElementById('app-scroll').scrollTop = 0;

    document.getElementById('album-type-badge').textContent = album.type || 'Release';
    const cover = document.getElementById('album-detail-cover');
    cover.dataset.fallbackApplied = '';
    cover.src = album.cover || FALLBACK_COVER;
    bindImageFallback(cover);
    document.getElementById('album-detail-title').textContent = album.title;
    document.getElementById('album-detail-artist').textContent = album.artist;
    document.getElementById('album-detail-meta').textContent = `${album.releaseYear || ''} • ${album.trackCount || ''} Track${(album.trackCount || 1) > 1 ? 's' : ''}`;

    const listEl = document.getElementById('album-tracks-list');
    listEl.innerHTML = '<p class="text-xs text-zinc-400 text-center py-8">Loading tracklist...</p>';

    const tracks = await fetchAlbumTracks(album.collectionId);
    if (requestId !== albumRequestId) return;
    uiState.currentAlbumTracks = tracks;
    tracks.forEach((track) => {
      if (!track.cover || track.cover === FALLBACK_COVER) track.cover = album.cover || FALLBACK_COVER;
    });
    renderTrackRows(listEl, tracks);
  }

  // ==========================================
  // 4. TRACK ACTION & PLAYLIST PICKER MODALS
  // ==========================================
  function openTrackActionModal(track) {
    if (!track) return;
    uiState.actionTargetTrack = track;
    document.getElementById('action-track-cover').src = track.cover || FALLBACK_COVER;
    document.getElementById('action-track-title').textContent = track.title;
    document.getElementById('action-track-artist').textContent = track.artist;
    document.getElementById('action-fav-label').textContent = BytePlayer.isLiked(track)
      ? 'Remove from Favorites'
      : 'Add to Favorites';
    document.getElementById('track-action-modal').classList.remove('hidden');
  }

  function openPlaylistPickerModal(trackToAdd = null) {
    uiState.playlistModalTrack = trackToAdd;
    const modal = document.getElementById('playlist-picker-modal');
    const heading = document.getElementById('playlist-modal-heading');
    const input = document.getElementById('new-playlist-name-input');
    const listEl = document.getElementById('playlist-picker-list');

    heading.textContent = trackToAdd ? `Add "${trackToAdd.title}" to...` : 'Create New Playlist';
    input.value = '';
    modal.classList.remove('hidden');

    if (!pState.playlists.length) {
      listEl.innerHTML = '<p class="text-zinc-400 py-4 text-center">No playlists yet. Enter a name above to create one.</p>';
      return;
    }

    listEl.innerHTML = pState.playlists
      .map(
        (pl) => `
        <button data-pick-pl="${pl.id}" class="pick-pl-row w-full py-2.5 flex items-center justify-between gap-2 text-left active:bg-white/5">
          <div class="flex items-center gap-2.5 min-w-0">
            <img src="${pl.tracks[0]?.cover || FALLBACK_COVER}" alt="" class="w-9 h-9 rounded-lg object-cover bg-zinc-800" />
            <div class="min-w-0">
              <p class="font-semibold text-white truncate">${escapeHtml(pl.name)}</p>
              <p class="text-zinc-400">${pl.tracks.length} song${pl.tracks.length === 1 ? '' : 's'}</p>
            </div>
          </div>
          <span class="text-[#fa243c] font-bold">${trackToAdd ? '+ Add' : 'Open'}</span>
        </button>
      `
      )
      .join('');

    listEl.querySelectorAll('.pick-pl-row').forEach((btn) => {
      btn.addEventListener('click', () => {
        const plId = btn.dataset.pickPl;
        if (uiState.playlistModalTrack) {
          BytePlayer.addTrackToPlaylist(plId, uiState.playlistModalTrack);
          modal.classList.add('hidden');
        } else {
          const found = pState.playlists.find((p) => p.id === plId);
          modal.classList.add('hidden');
          if (found) openCustomPlaylistView(found);
        }
      });
    });
  }

  // ==========================================
  // 5. SEARCH & TRACK LIST RENDERING
  // ==========================================
  function bindArtistLinks(root) {
    root.querySelectorAll('.artist-link').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        openArtistPage(btn.dataset.artistName);
      });
    });
  }

  function renderTrackRows(container, tracks, activeIdx = -1, isQueueList = false, customPlaylistId = null) {
    if (!tracks.length) {
      container.innerHTML = '<p class="text-xs text-zinc-500 text-center py-8">No songs found.</p>';
      return;
    }
    container.innerHTML = tracks
      .map(
        (t, idx) => `
        <div data-idx="${idx}" class="track-row flex items-center gap-3 py-2.5 active:bg-white/5 transition cursor-pointer">
          <div class="relative w-12 h-12 rounded-[8px] overflow-hidden bg-zinc-900 flex-shrink-0">
            <img src="${t.cover || FALLBACK_COVER}" alt="" class="w-full h-full object-cover" loading="lazy" />
            ${t.source === 'youtube' ? `<span class="absolute bottom-0.5 right-0.5 px-1 rounded bg-red-600/95 text-[8px] font-extrabold text-white tracking-tight">${t.mediaType === 'video' ? 'VIDEO' : 'YT'}</span>` : ''}
          </div>
          <div class="min-w-0 flex-1">
            <p class="text-[15px] font-medium ${idx === activeIdx ? 'text-[#fa243c]' : 'text-white'} truncate">${escapeHtml(t.title)}</p>
            <button data-artist-name="${escapeHtml(t.artist)}" class="artist-link text-[13px] text-zinc-400 hover:text-white hover:underline truncate block max-w-full text-left">
              ${escapeHtml(t.artist)}
            </button>
            ${t.source === 'itunes-meta' ? `<span class="text-[9px] font-semibold uppercase tracking-wider text-sky-300">${escapeHtml(t.provider || 'Provider listing')}</span>` : ''}
            ${t.source === 'pencari' ? '<span class="text-[9px] font-semibold uppercase tracking-wider text-emerald-300">PENCARIMUSIC STREAM</span>' : ''}
            ${t.providerUrl ? `<a href="${escapeHtml(t.providerUrl)}" target="_blank" rel="noopener noreferrer" class="block text-[10px] text-sky-300 hover:underline">Open full track in ${escapeHtml(t.provider || 'music service')}</a>` : ''}
            ${t.losslessStreamUrl || t.source === 'internet-archive' ? `<a href="${escapeHtml(t.losslessArchiveUrl || t.archiveUrl)}" target="_blank" rel="noopener noreferrer" class="text-[10px] text-emerald-300 hover:underline">Internet Archive</a><span class="text-zinc-600"> · </span><a href="${escapeHtml(t.losslessLicenseUrl || t.licenseUrl || t.archiveUrl)}" target="_blank" rel="noopener noreferrer" class="text-[10px] text-emerald-300 hover:underline">License</a>` : ''}
          </div>
          <span class="text-[9px] font-bold tracking-wider text-[#fa243c]">${isQueueList && t.isAutoplay ? 'RADIO' : t.losslessStreamUrl ? `${escapeHtml(t.losslessFormat || 'LOSSLESS')} AVAILABLE` : t.source === 'internet-archive' ? `${escapeHtml(t.audioFormat || t.losslessFormat || 'FULL TRACK')} • OPEN LICENSE` : ''}</span>
          <span class="text-[10px] text-zinc-500 tabular-nums">${t.duration ? BytePlayer.formatTime(t.duration) : ''}</span>
          ${
            isQueueList
              ? `<button data-remove-q="${idx}" aria-label="Remove from Queue" class="p-1.5 text-zinc-400 hover:text-rose-400">
                  <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"/></svg>
                </button>`
              : customPlaylistId
                ? `<button data-remove-pl="${idx}" aria-label="Remove from Playlist" class="p-1.5 text-zinc-400 hover:text-rose-400">
                    <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"/></svg>
                  </button>`
                : `<button data-more-idx="${idx}" aria-label="Track options" class="p-1.5 text-zinc-400 hover:text-white">
                    <svg class="w-4 h-4" fill="currentColor" viewBox="0 0 24 24"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>
                  </button>`
          }
        </div>
      `
      )
      .join('');

    container.querySelectorAll('.track-row').forEach((row) => {
      bindImageFallback(row.querySelector('img'));
      row.addEventListener('click', (e) => {
        if (e.target.closest('button, a')) return;
        BytePlayer.playTrackFromList(tracks, parseInt(row.dataset.idx, 10));
      });
    });

    container.querySelectorAll('[data-more-idx]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        openTrackActionModal(tracks[parseInt(btn.dataset.moreIdx, 10)]);
      });
    });

    container.querySelectorAll('[data-remove-q]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        BytePlayer.removeFromQueue(parseInt(btn.dataset.removeQ, 10));
      });
    });

    container.querySelectorAll('[data-remove-pl]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        BytePlayer.removeTrackFromPlaylist(customPlaylistId, parseInt(btn.dataset.removePl, 10));
      });
    });

    bindArtistLinks(container);
  }

  function renderSquareGrid(container, tracks) {
    if (!tracks.length) {
      container.innerHTML =
        '<p class="col-span-2 text-xs text-zinc-500 text-center py-8">Favorite or play songs to fill your library.</p>';
      return;
    }
    container.innerHTML = tracks
      .map(
        (t, idx) => `
        <div data-idx="${idx}" class="grid-card space-y-1.5 cursor-pointer active:opacity-75 transition">
          <div class="relative aspect-square w-full rounded-xl overflow-hidden bg-zinc-900 border border-white/10 shadow-md">
            <img src="${t.cover || FALLBACK_COVER}" alt="" class="w-full h-full object-cover" loading="lazy" />
            <button data-grid-more="${idx}" aria-label="Options" class="absolute top-1.5 right-1.5 w-7 h-7 rounded-full bg-black/60 backdrop-blur-md flex items-center justify-center text-white">
              <svg class="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 24 24"><circle cx="6" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="18" cy="12" r="2"/></svg>
            </button>
            ${t.source === 'youtube' ? '<span class="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/75 backdrop-blur-md text-[9px] font-bold text-red-400 border border-white/10">YT AUDIO</span>' : ''}
          </div>
          <div>
            <p class="text-[13px] font-medium text-white truncate leading-tight">${escapeHtml(t.title)}</p>
            <button data-artist-name="${escapeHtml(t.artist)}" class="artist-link text-[12px] text-zinc-400 hover:text-white hover:underline truncate leading-tight mt-0.5 block max-w-full text-left">
              ${escapeHtml(t.artist)}
            </button>
          </div>
        </div>
      `
      )
      .join('');

    container.querySelectorAll('.grid-card').forEach((card) => {
      card.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        BytePlayer.playTrackFromList(tracks, parseInt(card.dataset.idx, 10));
      });
    });

    container.querySelectorAll('[data-grid-more]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        openTrackActionModal(tracks[parseInt(btn.dataset.gridMore, 10)]);
      });
    });

    bindArtistLinks(container);
  }

  function renderLibraryPlaylists() {
    const grid = document.getElementById('library-playlists-grid');
    document.getElementById('playlist-total-count').textContent = `${pState.playlists.length} playlist${pState.playlists.length === 1 ? '' : 's'}`;

    if (!pState.playlists.length) {
      grid.innerHTML = `
        <button id="btn-empty-create-pl" class="col-span-2 p-5 rounded-2xl bg-zinc-900/70 border border-dashed border-white/15 text-center space-y-1 active:bg-zinc-900 transition">
          <p class="text-sm font-bold text-white">+ Create Your First Playlist</p>
          <p class="text-xs text-zinc-400">Organize your favorite songs into custom mixes</p>
        </button>
      `;
      document.getElementById('btn-empty-create-pl')?.addEventListener('click', () => openPlaylistPickerModal(null));
      return;
    }

    grid.innerHTML = pState.playlists
      .map(
        (pl, idx) => `
        <div data-pl-idx="${idx}" class="custom-pl-card space-y-1.5 cursor-pointer active:opacity-80 transition">
          <div class="relative aspect-square w-full rounded-xl overflow-hidden bg-gradient-to-br from-[#fa243c]/40 to-zinc-900 border border-white/10 shadow-md">
            <img src="${pl.tracks[0]?.cover || FALLBACK_COVER}" alt="" class="w-full h-full object-cover" loading="lazy" />
            <button data-pl-play="${idx}" aria-label="Play ${escapeHtml(pl.name)}" class="absolute bottom-2 right-2 w-8 h-8 rounded-full bg-[#fa243c] text-white flex items-center justify-center shadow-lg">
              <svg class="w-3.5 h-3.5 ml-0.5" fill="currentColor" viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>
            </button>
          </div>
          <div>
            <p class="text-[13px] font-bold text-white truncate leading-tight">${escapeHtml(pl.name)}</p>
            <p class="text-[11px] text-zinc-400 truncate mt-0.5">${pl.tracks.length} song${pl.tracks.length === 1 ? '' : 's'}</p>
          </div>
        </div>
      `
      )
      .join('');

    grid.querySelectorAll('.custom-pl-card').forEach((card) => {
      card.addEventListener('click', (e) => {
        if (e.target.closest('[data-pl-play]')) return;
        const pl = pState.playlists[parseInt(card.dataset.plIdx, 10)];
        if (pl) openCustomPlaylistView(pl);
      });
    });

    grid.querySelectorAll('[data-pl-play]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const pl = pState.playlists[parseInt(btn.dataset.plPlay, 10)];
        if (pl?.tracks?.length) BytePlayer.playTrackFromList(pl.tracks, 0);
        else showToast('This playlist has no songs yet');
      });
    });
  }

  function updateFilterPillsUI() {
    document.querySelectorAll('.filter-pill').forEach((btn) => {
      const active = btn.dataset.filter === uiState.searchFilter;
      btn.className = active
        ? 'filter-pill px-3.5 py-1.5 rounded-full text-xs font-semibold bg-[#fa243c] text-white transition flex-shrink-0'
        : 'filter-pill px-3.5 py-1.5 rounded-full text-xs font-semibold bg-zinc-900 text-zinc-300 border border-white/10 transition flex-shrink-0';
    });
  }

  function renderSearchSuggestions(query = '') {
    const input = document.getElementById('search-input');
    const dropdown = document.getElementById('home-search-suggestions');
    const cleanQuery = query.trim().toLowerCase();
    const tracks = [
      ...pState.recent,
      ...pState.liked,
      ...uiState.curatedCards.flatMap((card) => card.tracks || [])
    ];
    const seen = new Set();
    const matches = tracks.filter((track) => {
      const key = `${track.source}:${track.id}`;
      if (!track.title || seen.has(key)) return false;
      seen.add(key);
      return !cleanQuery || `${track.title} ${track.artist}`.toLowerCase().includes(cleanQuery);
    }).slice(0, 6);
    const trending = cleanQuery ? [] : uiState.curatedCards.slice(0, 4).map((card) => ({
      title: card.title,
      artist: card.subtitle,
      query: card.title
    }));

    if (!cleanQuery && !matches.length && !trending.length) {
      dropdown.classList.add('hidden');
      input.setAttribute('aria-expanded', 'false');
      return;
    }

    let html = `<p class="px-3 pt-3 pb-1 text-[10px] font-bold uppercase tracking-wider text-zinc-500">${cleanQuery ? 'Suggestions' : 'Try these'}</p>`;
    if (cleanQuery) {
      html += `<button type="button" data-search-query="${escapeHtml(query.trim())}" class="w-full px-3 py-2 text-left text-sm text-white hover:bg-white/5">Search all catalogs for “${escapeHtml(query.trim())}”</button>`;
    }
    const suggestions = cleanQuery
      ? matches.map((track) => ({ ...track, query: `${track.title} ${track.artist}` }))
      : [...matches, ...trending];
    suggestions.forEach((suggestion, idx) => {
      html += `<button type="button" data-suggestion="${idx}" class="w-full px-3 py-2 flex items-center gap-3 text-left hover:bg-white/5">
        <span class="w-8 h-8 rounded-lg bg-white/10 flex items-center justify-center text-[10px] font-bold text-zinc-300">${suggestion.source === 'youtube' ? 'YT' : '♪'}</span>
        <span class="min-w-0 flex-1"><span class="block truncate text-sm text-white">${escapeHtml(suggestion.title)}</span><span class="block truncate text-[11px] text-zinc-400">${escapeHtml(suggestion.artist || '')}</span></span>
        <span class="text-[10px] text-zinc-500">${suggestion.source ? 'Play' : 'Search'}</span>
      </button>`;
    });
    dropdown.innerHTML = html;
    dropdown.classList.remove('hidden');
    input.setAttribute('aria-expanded', 'true');

    dropdown.querySelector('[data-search-query]')?.addEventListener('click', (event) => {
      const value = event.currentTarget.dataset.searchQuery;
      input.value = value;
      dropdown.classList.add('hidden');
      input.setAttribute('aria-expanded', 'false');
      handleSearch(value);
    });
    dropdown.querySelectorAll('[data-suggestion]').forEach((button) => {
      button.addEventListener('click', () => {
        const selected = suggestions[Number(button.dataset.suggestion)];
        dropdown.classList.add('hidden');
        input.setAttribute('aria-expanded', 'false');
        input.blur();
        if (selected.source) {
          BytePlayer.playTrackFromList([selected], 0);
        } else {
          input.value = selected.query;
          handleSearch(selected.query);
        }
      });
    });
  }

  function renderDualSearchResults() {
    const resultsEl = document.getElementById('search-results');
    const statusEl = document.getElementById('search-status');
    const { pencari = [], licensed = [], youtube, videos = [] } = uiState.searchResultsData;

    const showPencari = uiState.searchFilter === 'all' || uiState.searchFilter === 'pencari';
    const showLicensed = uiState.searchFilter === 'all' || uiState.searchFilter === 'licensed';
    const showYoutube = uiState.searchFilter === 'all' || uiState.searchFilter === 'youtube';
    const showVideos = uiState.searchFilter === 'all' || uiState.searchFilter === 'videos';

    const visiblePencari = showPencari ? pencari : [];
    const visibleLicensed = showLicensed ? licensed : [];
    const visibleYoutube = showYoutube ? youtube : [];
    const visibleVideos = showVideos ? videos : [];

    if (!visiblePencari.length && !visibleLicensed.length && !visibleYoutube.length && !visibleVideos.length) {
      statusEl.textContent = 'No results found for this filter. Try switching to "All" or another query.';
      statusEl.classList.remove('hidden');
      resultsEl.innerHTML = '';
      return;
    }

    statusEl.classList.add('hidden');
    let html = '';

    const sectionMarkup = {
      pencari: `
        <div class="space-y-1">
          <div class="flex items-center justify-between gap-2">
            <h2 class="text-base font-bold tracking-tight text-white">PencariMusic Add-on</h2>
            <span class="px-2 py-0.5 rounded bg-white/10 text-[10px] font-bold tracking-wider text-emerald-300">DURATION CHECKED ON PLAY</span>
          </div>
          <div id="search-sec-pencari" class="divide-y divide-white/10"></div>
        </div>
      `,
      licensed: `
        <div class="space-y-1">
          <div class="flex items-center justify-between gap-2">
            <h2 class="text-base font-bold tracking-tight text-white">Free Full Tracks</h2>
            <span class="px-2 py-0.5 rounded bg-white/10 text-[10px] font-bold tracking-wider text-emerald-300">OPEN-LICENSED • FULL-LENGTH</span>
          </div>
          <p class="text-[11px] leading-relaxed text-zinc-500">Internet Archive recordings with Creative Commons or public-domain license metadata. Availability varies by song.</p>
          <div id="search-sec-licensed" class="divide-y divide-white/10"></div>
        </div>
      `
    };
    const sectionOrder = pState.enginePref === 'pencari'
      ? ['pencari', 'licensed', 'youtube', 'videos']
      : ['licensed', 'pencari', 'youtube', 'videos'];
    const sectionVisible = {
      pencari: visiblePencari.length,
      licensed: visibleLicensed.length,
      youtube: visibleYoutube.length,
      videos: visibleVideos.length
    };
    for (const section of sectionOrder) {
      if (sectionMarkup[section]) {
        if (sectionVisible[section]) html += sectionMarkup[section];
        continue;
      }
      if (section === 'youtube' && visibleYoutube.length) {
        html += `
          <div class="space-y-1">
            <div class="flex items-center justify-between">
              <h2 class="text-base font-bold tracking-tight text-white">YouTube Audio</h2>
              <span class="px-2 py-0.5 rounded bg-white/10 text-[10px] font-bold tracking-wider text-zinc-300">ADAPTIVE QUALITY</span>
            </div>
            <div id="search-sec-youtube" class="divide-y divide-white/10"></div>
          </div>
        `;
      }
      if (section === 'videos' && visibleVideos.length) {
        html += `
          <div class="space-y-1">
            <div class="flex items-center justify-between gap-2">
              <h2 class="text-base font-bold tracking-tight text-white">YouTube Video</h2>
              <span class="px-2 py-0.5 rounded bg-white/10 text-[10px] font-bold tracking-wider text-red-300">EMBEDDED PLAYER</span>
            </div>
            <div id="search-sec-videos" class="divide-y divide-white/10"></div>
          </div>
        `;
      }
    }

    resultsEl.innerHTML = html;

    if (visiblePencari.length) renderTrackRows(document.getElementById('search-sec-pencari'), visiblePencari);
    if (visibleLicensed.length) renderTrackRows(document.getElementById('search-sec-licensed'), visibleLicensed);
    if (visibleYoutube.length) renderTrackRows(document.getElementById('search-sec-youtube'), visibleYoutube);
    if (visibleVideos.length) renderTrackRows(document.getElementById('search-sec-videos'), visibleVideos);
  }

  let searchRequestId = 0;
  async function handleSearch(query) {
    const requestId = ++searchRequestId;
    const statusEl = document.getElementById('search-status');
    const resultsEl = document.getElementById('search-results');
    const defaultContent = document.getElementById('home-default-content');
    const searchPanel = document.getElementById('home-search-panel');
    const pillsEl = document.getElementById('search-filter-pills');
    const cancelBtn = document.getElementById('btn-search-cancel');

    if (!query.trim()) {
      uiState.searchResultsData = { pencari: [], licensed: [], youtube: [], videos: [] };
      resultsEl.innerHTML = '';
      document.getElementById('home-search-suggestions').classList.add('hidden');
      document.getElementById('search-input').setAttribute('aria-expanded', 'false');
      statusEl.classList.add('hidden');
      pillsEl.classList.add('hidden');
      searchPanel.classList.add('hidden');
      defaultContent.classList.remove('hidden');
      cancelBtn.classList.add('hidden');
      return;
    }

    defaultContent.classList.add('hidden');
    searchPanel.classList.remove('hidden');
    cancelBtn.classList.remove('hidden');
    pillsEl.classList.remove('hidden');
    updateFilterPillsUI();

    statusEl.textContent = `Searching the music catalog and YouTube for "${query}"...`;
    statusEl.classList.remove('hidden');

    BytePlayer.ensureYtPlayer();

    const results = await searchDualCatalog(query, pState.ytApiKey, pState.audioQualityPreference);
    if (requestId !== searchRequestId) return;
    if (pState.enginePref === 'youtube') {
      results.pencari = [];
      results.licensed = [];
    }
    uiState.searchResultsData = results;

    renderDualSearchResults();
  }

  function renderHomeRecent() {
    const sec = document.getElementById('home-recent-section');
    const grid = document.getElementById('home-recent-grid');
    if (!pState.recent.length) {
      sec.classList.add('hidden');
      return;
    }
    sec.classList.remove('hidden');
    renderSquareGrid(grid, pState.recent.slice(0, 6));
  }

  function renderLibrary() {
    document.getElementById('liked-count').textContent = pState.liked.length;
    document.getElementById('queue-count').textContent = pState.queue.length;
    document.getElementById('btn-play-all-liked').classList.toggle('hidden', pState.liked.length === 0);
    renderLibraryPlaylists();
    renderSquareGrid(document.getElementById('library-grid'), pState.liked);
  }

  function renderSheetQueue() {
    document.getElementById('queue-count').textContent = pState.queue.length;
    const autoplayBtn = document.getElementById('btn-autoplay');
    autoplayBtn.textContent = `Autoplay ${pState.autoplay ? 'On' : 'Off'}`;
    autoplayBtn.setAttribute('aria-pressed', String(pState.autoplay));
    autoplayBtn.classList.toggle('bg-[#fa243c]', pState.autoplay);
    autoplayBtn.classList.toggle('text-white', pState.autoplay);
    autoplayBtn.classList.toggle('bg-white/10', !pState.autoplay);
    autoplayBtn.classList.toggle('text-white/70', !pState.autoplay);
    renderTrackRows(document.getElementById('sheet-queue-list'), pState.queue, pState.currentIndex, true);
  }

  // ==========================================
  // 6. EVENT BINDINGS
  // ==========================================
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  document.querySelectorAll('.filter-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      uiState.searchFilter = btn.dataset.filter;
      updateFilterPillsUI();
      renderDualSearchResults();
    });
  });

  let searchTimer;
  const searchInput = document.getElementById('search-input');
  searchInput.addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    renderSearchSuggestions(e.target.value);
    searchTimer = setTimeout(() => handleSearch(e.target.value), 420);
  });
  searchInput.addEventListener('focus', () => renderSearchSuggestions(searchInput.value));
  searchInput.addEventListener('keydown', (event) => {
    const dropdown = document.getElementById('home-search-suggestions');
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      clearTimeout(searchTimer);
      dropdown.classList.add('hidden');
      searchInput.setAttribute('aria-expanded', 'false');
      handleSearch(searchInput.value);
    } else if (event.key === 'Escape') {
      dropdown.classList.add('hidden');
      searchInput.setAttribute('aria-expanded', 'false');
    }
  });
  document.addEventListener('click', (event) => {
    if (event.target.closest('#search-input') || event.target.closest('#home-search-suggestions')) return;
    document.getElementById('home-search-suggestions').classList.add('hidden');
    searchInput.setAttribute('aria-expanded', 'false');
  });
  document.getElementById('btn-search-cancel').addEventListener('click', () => {
    const inp = document.getElementById('search-input');
    inp.value = '';
    document.getElementById('home-search-suggestions').classList.add('hidden');
    handleSearch('');
  });

  // Playlist Detail View Controls
  document.getElementById('btn-playlist-back').addEventListener('click', () => {
    uiState.activePlaylistView = null;
    switchTab(uiState.previousView);
  });
  document.getElementById('btn-playlist-play-all').addEventListener('click', () => {
    if (uiState.activePlaylistView?.tracks?.length) {
      BytePlayer.playTrackFromList(uiState.activePlaylistView.tracks, 0);
    } else {
      showToast('No tracks to play');
    }
  });
  document.getElementById('btn-delete-playlist').addEventListener('click', () => {
    if (uiState.activePlaylistView?.type === 'custom') {
      BytePlayer.deletePlaylist(uiState.activePlaylistView.id);
      uiState.activePlaylistView = null;
      switchTab('library');
    }
  });

  // Artist & Album Navigation
  document.getElementById('btn-artist-back').addEventListener('click', () => switchTab(uiState.previousView));
  document.getElementById('btn-artist-play-all').addEventListener('click', () => {
    if (uiState.currentArtistData?.topSongs?.length) {
      BytePlayer.playTrackFromList(uiState.currentArtistData.topSongs, 0);
    }
  });
  document.getElementById('btn-album-back').addEventListener('click', () => {
    if (uiState.currentArtistData) {
      hideAllViews();
      document.getElementById('view-artist').classList.remove('hidden');
    } else {
      switchTab(uiState.previousView);
    }
  });
  document.getElementById('album-detail-artist').addEventListener('click', (e) => {
    openArtistPage(e.currentTarget.textContent);
  });
  document.getElementById('btn-album-play-all').addEventListener('click', () => {
    if (uiState.currentAlbumTracks.length) {
      BytePlayer.playTrackFromList(uiState.currentAlbumTracks, 0);
    }
  });

  document.getElementById('sheet-artist').addEventListener('click', (e) => {
    openArtistPage(e.currentTarget.textContent);
  });
  document.getElementById('compact-artist').addEventListener('click', (e) => {
    openArtistPage(e.currentTarget.textContent);
  });

  // Library & Playlist Creation
  document.getElementById('btn-new-playlist').addEventListener('click', () => openPlaylistPickerModal(null));
  document.getElementById('btn-create-playlist-confirm').addEventListener('click', () => {
    const nameInput = document.getElementById('new-playlist-name-input');
    const created = BytePlayer.createPlaylist(nameInput.value, uiState.playlistModalTrack);
    if (created) {
      document.getElementById('playlist-picker-modal').classList.add('hidden');
      if (!uiState.playlistModalTrack) openCustomPlaylistView(created);
    } else {
      showToast('Enter a playlist name');
    }
  });
  document.getElementById('btn-close-playlist-picker').addEventListener('click', () => {
    document.getElementById('playlist-picker-modal').classList.add('hidden');
  });

  document.getElementById('lib-row-liked').addEventListener('click', () => {
    if (pState.liked.length) BytePlayer.playTrackFromList(pState.liked, 0);
    else showToast('Tap the heart on any song to favorite it');
  });
  document.getElementById('btn-play-all-liked').addEventListener('click', () => {
    if (pState.liked.length) BytePlayer.playTrackFromList(pState.liked, 0);
  });
  document.getElementById('lib-row-queue').addEventListener('click', () => {
    if (!pState.queue.length) {
      showToast('Queue is currently empty');
      return;
    }
    document.getElementById('player-sheet').classList.add('open');
    if (pState.sheetMode !== 'queue') BytePlayer.setSheetMode('queue');
    renderSheetQueue();
  });

  // Track Action Sheet (•••)
  document.getElementById('sheet-more').addEventListener('click', () => {
    openTrackActionModal(BytePlayer.getCurrentTrack());
  });
  document.getElementById('action-play-next').addEventListener('click', () => {
    BytePlayer.playNextInQueue(uiState.actionTargetTrack);
    document.getElementById('track-action-modal').classList.add('hidden');
  });
  document.getElementById('action-add-queue').addEventListener('click', () => {
    BytePlayer.addToQueue(uiState.actionTargetTrack);
    document.getElementById('track-action-modal').classList.add('hidden');
  });
  document.getElementById('action-add-playlist').addEventListener('click', () => {
    const track = uiState.actionTargetTrack;
    document.getElementById('track-action-modal').classList.add('hidden');
    if (track) openPlaylistPickerModal(track);
  });
  document.getElementById('action-toggle-fav').addEventListener('click', () => {
    BytePlayer.toggleFavorite(uiState.actionTargetTrack);
    document.getElementById('track-action-modal').classList.add('hidden');
  });
  document.getElementById('action-go-artist').addEventListener('click', () => {
    const track = uiState.actionTargetTrack;
    document.getElementById('track-action-modal').classList.add('hidden');
    if (track?.artist) openArtistPage(track.artist);
  });
  document.getElementById('btn-close-track-action').addEventListener('click', () => {
    document.getElementById('track-action-modal').classList.add('hidden');
  });

  // Mini-player & Now Playing Sheet
  const sheet = document.getElementById('player-sheet');
  document.getElementById('mini-tap-area').addEventListener('click', () => {
    sheet.classList.add('open');
    renderSheetQueue();
  });
  document.getElementById('sheet-drag-handle').addEventListener('click', () => {
    sheet.classList.remove('open');
  });
  document.getElementById('btn-minimize-player').addEventListener('click', () => {
    sheet.classList.remove('open');
  });

  let touchStartY = 0;
  sheet.addEventListener('touchstart', (e) => {
    touchStartY = e.touches[0].clientY;
  }, { passive: true });
  sheet.addEventListener('touchend', (e) => {
    const deltaY = e.changedTouches[0].clientY - touchStartY;
    if (deltaY > 95 && pState.sheetMode === 'art') sheet.classList.remove('open');
  }, { passive: true });

  document.getElementById('mini-play-pause').addEventListener('click', BytePlayer.togglePlay);
  document.getElementById('mini-next').addEventListener('click', BytePlayer.playNext);
  document.getElementById('mini-like').addEventListener('click', () => {
    BytePlayer.toggleFavorite(BytePlayer.getCurrentTrack());
  });

  document.getElementById('btn-play-pause').addEventListener('click', BytePlayer.togglePlay);
  document.getElementById('btn-next').addEventListener('click', BytePlayer.playNext);
  document.getElementById('btn-prev').addEventListener('click', BytePlayer.playPrev);

  document.getElementById('sheet-like').addEventListener('click', () => {
    BytePlayer.toggleFavorite(BytePlayer.getCurrentTrack());
  });
  document.getElementById('compact-like').addEventListener('click', () => {
    BytePlayer.toggleFavorite(BytePlayer.getCurrentTrack());
  });

  document.getElementById('btn-pip').addEventListener('click', BytePlayer.toggleFloatingPiP);
  document.getElementById('btn-visual-art').addEventListener('click', () => BytePlayer.setYtVisualMode('art'));
  document.getElementById('btn-visual-video').addEventListener('click', () => BytePlayer.setYtVisualMode('video'));
  document.getElementById('youtube-captions').value = pState.ytCaptionLanguage;
  document.getElementById('youtube-captions').addEventListener('change', (event) => {
    BytePlayer.setYoutubeCaptions(event.target.value);
  });
  document.getElementById('youtube-quality').value = pState.ytPlaybackQuality;
  document.getElementById('youtube-quality').addEventListener('change', (event) => {
    BytePlayer.setYoutubeQuality(event.target.value);
    showToast('YouTube may choose a different quality based on availability');
  });
  document.getElementById('btn-youtube-pip').addEventListener('click', () => {
    BytePlayer.setYtVisualMode('video');
    showToast('Use the YouTube player’s PiP control; support depends on your browser/device');
  });
  document.getElementById('btn-youtube-details').addEventListener('click', showYoutubeDetails);
  document.getElementById('btn-close-youtube-details').addEventListener('click', () => {
    document.getElementById('youtube-details-modal').classList.add('hidden');
  });

  document.getElementById('seek-slider').addEventListener('input', (e) => {
    BytePlayer.seekToPercent(parseFloat(e.target.value));
  });
  document.getElementById('volume-slider').addEventListener('input', (e) => {
    BytePlayer.setVolume(parseFloat(e.target.value));
  });

  document.getElementById('btn-mode-lyrics').addEventListener('click', () => {
    BytePlayer.setSheetMode('lyrics');
  });
  document.getElementById('btn-mode-queue').addEventListener('click', () => {
    BytePlayer.setSheetMode('queue');
    renderSheetQueue();
  });

  document.getElementById('btn-offset-minus').addEventListener('click', () => {
    ByteLyrics.adjustOffset(BytePlayer.getCurrentTrack(), -0.5, BytePlayer.getCurrentTime());
  });
  document.getElementById('btn-offset-plus').addEventListener('click', () => {
    ByteLyrics.adjustOffset(BytePlayer.getCurrentTrack(), 0.5, BytePlayer.getCurrentTime());
  });
  document.getElementById('btn-offset-reset').addEventListener('click', () => {
    ByteLyrics.adjustOffset(BytePlayer.getCurrentTrack(), 0, BytePlayer.getCurrentTime());
  });
  document.getElementById('btn-lyrics-search').addEventListener('click', () => {
    ByteLyrics.openManualPicker(BytePlayer.getCurrentTrack(), BytePlayer.seekToSeconds, showToast);
  });
  document.getElementById('btn-close-lyrics-picker').addEventListener('click', () => {
    document.getElementById('lyrics-picker-modal').classList.add('hidden');
  });

  document.getElementById('btn-shuffle').addEventListener('click', (e) => {
    pState.shuffle = !pState.shuffle;
    e.currentTarget.classList.toggle('bg-[#fa243c]', pState.shuffle);
    e.currentTarget.classList.toggle('text-white', pState.shuffle);
    showToast(pState.shuffle ? 'Shuffle On' : 'Shuffle Off');
  });

  document.getElementById('btn-repeat').addEventListener('click', (e) => {
    pState.repeat = pState.repeat === false ? 'all' : pState.repeat === 'all' ? 'one' : false;
    const active = pState.repeat !== false;
    e.currentTarget.classList.toggle('bg-[#fa243c]', active);
    e.currentTarget.classList.toggle('text-white', active);
    document.getElementById('repeat-label').textContent = pState.repeat === 'one' ? 'Repeat 1' : 'Repeat';
    showToast(pState.repeat === 'one' ? 'Repeat One' : pState.repeat === 'all' ? 'Repeat All' : 'Repeat Off');
  });

  document.getElementById('btn-clear-queue').addEventListener('click', () => {
    BytePlayer.clearUpcomingQueue();
  });
  document.getElementById('btn-autoplay').addEventListener('click', BytePlayer.toggleAutoplay);

  document.getElementById('btn-refresh-picks').addEventListener('click', () => {
    showToast('Refreshing charts...');
    initCuratedCharts(true);
  });
  document.getElementById('btn-clear-recent').addEventListener('click', () => {
    BytePlayer.clearRecent();
    showToast('Recently played cleared');
  });

  // About & Settings Modals
  const aboutModal = document.getElementById('about-modal');
  document.getElementById('btn-about').addEventListener('click', () => aboutModal.classList.remove('hidden'));
  document.getElementById('home-dev-banner').addEventListener('click', () => aboutModal.classList.remove('hidden'));
  document.getElementById('btn-close-about').addEventListener('click', () => aboutModal.classList.add('hidden'));

  const settingsModal = document.getElementById('settings-modal');
  document.getElementById('btn-settings').addEventListener('click', () => {
    document.getElementById('engine-pref-select').value = pState.enginePref;
    document.getElementById('yt-api-key-input').value = pState.ytApiKey;
    document.getElementById('audio-quality-select').value = pState.audioQualityPreference;
    settingsModal.classList.remove('hidden');
  });

  document.getElementById('btn-close-settings').addEventListener('click', () => {
    const previousEngine = pState.enginePref;
    const previousKey = pState.ytApiKey;
    const previousQuality = pState.audioQualityPreference;
    pState.enginePref = document.getElementById('engine-pref-select').value;
    pState.ytApiKey = document.getElementById('yt-api-key-input').value.trim();
    BytePlayer.setAudioQualityPreference(document.getElementById('audio-quality-select').value);
    localStorage.setItem('bytemusic_engine', pState.enginePref);
    localStorage.setItem('bytemusic_yt_api_key', pState.ytApiKey);
    settingsModal.classList.add('hidden');
    if (document.getElementById('search-input').value.trim() &&
        (previousEngine !== pState.enginePref || previousKey !== pState.ytApiKey ||
          previousQuality !== pState.audioQualityPreference)) {
      handleSearch(document.getElementById('search-input').value);
    }
    showToast('Settings saved');
  });

  document.getElementById('btn-force-update').addEventListener('click', async () => {
    showToast('Clearing cache & updating...');
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      for (const r of regs) await r.unregister();
    }
    if ('caches' in window) {
      const keys = await caches.keys();
      for (const k of keys) await caches.delete(k);
    }
    window.location.href = window.location.pathname + '?v=' + Date.now();
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js?v=33').catch(() => {});
  }

  renderHomeRecent();
  renderLibrary();
  initCuratedCharts();
})();
