window.ByteLyrics = (() => {
  const { fetchLyrics, searchLyricsCandidates, parseLRC } = window.ByteAPI;

  let lines = [];
  let activeIdx = -1;
  let lyricsRequestId = 0;
  let offsets = JSON.parse(localStorage.getItem('bytemusic_lyric_offsets') || '{}');

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatTime(sec) {
    if (!sec || isNaN(sec) || sec < 0) return '0:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  }

  function getOffset(track) {
    return track ? Number(offsets[track.id] || 0) : 0;
  }

  function updateOffsetLabel(track) {
    const val = getOffset(track);
    const sign = val > 0 ? '+' : '';
    const el = document.getElementById('btn-offset-reset');
    if (el) el.textContent = `${sign}${val.toFixed(1)}s`;
  }

  function adjustOffset(track, delta, currentRawTime) {
    if (!track) return;
    const nextVal = delta === 0 ? 0 : Math.round((getOffset(track) + delta) * 10) / 10;
    offsets[track.id] = nextVal;
    localStorage.setItem('bytemusic_lyric_offsets', JSON.stringify(offsets));
    updateOffsetLabel(track);
    activeIdx = -1;
    syncHighlight(currentRawTime, track, false);
  }

  function getActiveLineText() {
    return activeIdx >= 0 && lines[activeIdx] ? lines[activeIdx].text : '';
  }

  function renderSyncedLines(newLines, onSeekSec) {
    const container = document.getElementById('lyrics-scroll-area');
    lines = newLines;
    activeIdx = -1;

    container.innerHTML =
      lines
        .map((line, idx) => {
          const content = line.isInterlude
            ? '<span class="interlude-dot"></span><span class="interlude-dot"></span><span class="interlude-dot"></span>'
            : escapeHtml(line.text);
          return `
            <p data-idx="${idx}" data-time="${line.time}"
               class="lyric-line text-[26px] sm:text-3xl font-bold cursor-pointer leading-tight tracking-tight">
              ${content}
            </p>
          `;
        })
        .join('') + '<div class="h-36"></div>';

    container.querySelectorAll('.lyric-line').forEach((el) => {
      el.addEventListener('click', () => {
        if (onSeekSec) onSeekSec(parseFloat(el.dataset.time));
      });
    });
  }

  async function loadForTrack(track, onSeekSec) {
    const requestId = ++lyricsRequestId;
    const container = document.getElementById('lyrics-scroll-area');
    lines = [];
    activeIdx = -1;
    updateOffsetLabel(track);
    container.innerHTML =
      '<p class="text-white/50 text-lg font-bold text-center mt-24">Finding synced lyrics...</p>';

    try {
      const res = await fetchLyrics(track.title, track.artist, track.duration);
      if (requestId !== lyricsRequestId) return;
      if (res.type === 'synced') {
        renderSyncedLines(res.lines, onSeekSec);
      } else {
        container.innerHTML = `<div class="space-y-5 text-white/85 text-2xl font-bold leading-snug whitespace-pre-line pb-24">${escapeHtml(res.text)}</div>`;
      }
    } catch (_) {
      if (requestId !== lyricsRequestId) return;
      container.innerHTML =
        '<p class="text-white/45 text-lg font-bold text-center mt-24">No lyrics found. Tap "Fix Sync / Match" above to search manually.</p>';
    }
  }

  function syncHighlight(rawTime, track, isLyricsViewOpen) {
    if (!lines.length) return;
    const currentTime = rawTime + getOffset(track);

    let idx = -1;
    for (let i = 0; i < lines.length; i++) {
      if (currentTime >= lines[i].time) idx = i;
      else break;
    }

    if (idx !== -1 && idx !== activeIdx) {
      activeIdx = idx;
      const domLines = document.getElementById('lyrics-scroll-area').querySelectorAll('.lyric-line');
      domLines.forEach((el, i) => {
        const dist = Math.abs(i - idx);
        el.classList.toggle('active', dist === 0);
        el.classList.toggle('near', dist === 1);
      });
      if (isLyricsViewOpen && domLines[idx]) {
        domLines[idx].scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
  }

  async function openManualPicker(track, onSeekSec, notifyFn) {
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
      resultsEl.innerHTML = items
        .map(
          (item, idx) => `
          <button data-lrc-idx="${idx}" class="lrc-pick-row w-full py-2.5 text-left flex items-center justify-between gap-2 active:bg-white/5">
            <div class="min-w-0 flex-1">
              <p class="font-semibold text-white truncate">${escapeHtml(item.trackName)}</p>
              <p class="text-zinc-400 truncate">${escapeHtml(item.artistName)} • ${formatTime(item.duration)}</p>
            </div>
            <span class="px-2 py-0.5 rounded text-[10px] font-bold ${item.hasSynced ? 'bg-[#fa243c]/20 text-[#fa243c]' : 'bg-white/10 text-zinc-400'}">
              ${item.hasSynced ? 'SYNCED' : 'PLAIN'}
            </span>
          </button>
        `
        )
        .join('');

      resultsEl.querySelectorAll('.lrc-pick-row').forEach((btn) => {
        btn.addEventListener('click', () => {
          const picked = items[parseInt(btn.dataset.lrcIdx, 10)];
          if (picked.hasSynced) {
            renderSyncedLines(parseLRC(picked.syncedLyrics), onSeekSec);
          } else if (picked.plainLyrics) {
            lines = [];
            document.getElementById('lyrics-scroll-area').innerHTML = `<div class="space-y-5 text-white/85 text-2xl font-bold leading-snug whitespace-pre-line pb-24">${escapeHtml(picked.plainLyrics)}</div>`;
          }
          modal.classList.add('hidden');
          if (notifyFn) notifyFn('Lyrics updated');
        });
      });
    };

    runPickerSearch(input.value);
    input.oninput = () => {
      clearTimeout(input._t);
      input._t = setTimeout(() => runPickerSearch(input.value), 400);
    };
  }

  return {
    getOffset,
    adjustOffset,
    getActiveLineText,
    loadForTrack,
    syncHighlight,
    openManualPicker
  };
})();
