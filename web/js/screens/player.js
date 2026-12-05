// Full-screen player with remote-control keys, resume, speed and next/previous video.
import { Td } from '../td.js';
import { Prefs } from '../prefs.js';
import { formatDuration } from '../models.js';
import { h, clear, button, spinner } from '../ui.js';
import { Nav, KEY } from '../nav.js';
import { TdFileReader } from '../player/reader.js';
import { MsePlayer, UnsupportedError } from '../player/mse.js';
import { seriesOrder, videoEpisode, episodeLabel } from '../episodes.js';
import { findNextEpisode } from '../next-episode.js';

const SEEK_STEP = 10;
const SEEK_FAST = 30;
const OVERLAY_TIMEOUT_MS = 4000;
const SPEEDS = [0.75, 1, 1.2, 1.5, 1.75, 2];

export function playerScreen(queue, startIndex) {
  // Episodes play in episode order, whatever order the list was in.
  const picked = queue[startIndex];
  const ordered = picked ? seriesOrder(queue, picked) : null;
  if (ordered) {
    queue = ordered;
    startIndex = ordered.indexOf(picked);
  }
  const video = h('video', { class: 'video', autoplay: true, playsinline: true });
  const loader = h('div', { class: 'player-spinner hidden' }, spinner(56));
  const errorBox = h('div', { class: 'player-error hidden' });
  const title = h('div', { class: 'player-title one-line' });
  const counter = h('div', { class: 'muted' });
  const played = h('div', { class: 'tl-played' });
  const loaded = h('div', { class: 'tl-loaded' });
  const timeNow = h('span');
  const timeEnd = h('span');
  const status = h('span', { class: 'accent' });
  const note = h('div', { class: 'player-note muted' });
  const overlay = h(
    'div',
    { class: 'player-overlay' },
    title,
    counter,
    h(
      'div',
      { class: 'ltr' },
      h('div', { class: 'timeline' }, loaded, played),
      h('div', { class: 'times' }, timeNow, status, timeEnd),
    ),
    note,
    h('div', { class: 'player-help muted' }, 'OK עצירה והמשך. ימינה ושמאלה דילוג של 10 שניות. למטה פותח מהירות, סרטון הבא והקודם.'),
  );
  const options = h('div', { class: 'modal options hidden' });
  const subs = h('div', { class: 'subs' });
  const nextBox = h('div', { class: 'modal options hidden' });
  const el = h('div', { class: 'screen player' }, video, loader, errorBox, subs, overlay, options, nextBox);
  const screen = { el };

  let index = Math.min(Math.max(0, startIndex), queue.length - 1);
  let player = null;
  let lastInteraction = Date.now();
  let error = null;
  let speed = Prefs.speed;
  let autoplay = Prefs.autoplayNext;
  let pendingSeek = null;
  let seekTimer = null;
  let enterDownAt = 0;
  let enterTimer = null;
  let longHandled = false;
  let ended = false;

  const item = () => queue[index];

  function poke() {
    lastInteraction = Date.now();
    overlay.classList.remove('faded');
  }

  function saveProgress(atEnd) {
    const v = item();
    const d = video.duration;
    if (!(d > 0) || !isFinite(d)) return;
    const pos = atEnd ? d : pendingSeek != null ? pendingSeek : video.currentTime;
    Prefs.saveProgress(v.chatId, v.messageId, v.title, pos * 1000, d * 1000);
  }

  function stopCurrent() {
    if (!player) return;
    saveProgress(false);
    player.destroy();
    player = null;
    // Videos are not kept on the TV: free the memory and storage the download used.
    const v = item();
    Td.cancelDownload(v.fileId);
    Td.deleteFile(v.fileId);
  }

  function showError(message) {
    error = message;
    errorBox.classList.remove('hidden');
    clear(errorBox);
    errorBox.appendChild(h('div', { class: 'error big' }, message));
    errorBox.appendChild(h('div', { class: 'muted' }, 'לחץ OK כדי לנסות שוב, או חזרה ליציאה'));
    loader.classList.add('hidden');
    poke();
  }

  async function load() {
    const v = item();
    error = null;
    ended = false;
    errorBox.classList.add('hidden');
    title.textContent = v.title;
    const ep = v.ep !== undefined ? v.ep : (v.ep = videoEpisode(v));
    const position = queue.length > 1 ? index + 1 + ' מתוך ' + queue.length : '';
    counter.textContent = ep ? episodeLabel(ep) + (position ? ' · ' + position : '') : position;
    suggestion = null;
    suggestionAsked = false;
    note.textContent = '';
    loader.classList.remove('hidden');
    const saved = Prefs.progress(v.chatId, v.messageId);
    const start = saved && !saved.watched && saved.positionMs > 10000 ? saved.positionMs / 1000 - 3 : 0;
    const reader = new TdFileReader(v.fileId, v.size);
    const p = new MsePlayer(
      video,
      reader,
      start,
      (e) => {
        if (player === p) showError(e instanceof UnsupportedError ? e.message : 'לא ניתן לנגן את הסרטון (' + (e.message || e) + ')');
      },
      v.durationSec,
    );
    player = p;
    try {
      await p.start();
      if (player !== p) return;
      video.playbackRate = speed;
      if (p.notes.length) note.textContent = p.notes.join('. ');
      p.selectSubtitle(defaultSubtitle(p.subtitles));
      const playing = video.play();
      if (playing && playing.catch) playing.catch(() => {});
    } catch (e) {
      if (player === p) showError(e instanceof UnsupportedError ? e.message : 'לא ניתן לנגן את הסרטון (' + (e.message || e) + ')');
    }
    poke();
  }

  function go(delta) {
    const next = index + delta;
    if (next < 0 || next >= queue.length) return;
    stopCurrent();
    index = next;
    load();
    poke();
  }

  function togglePlay() {
    if (error) {
      stopCurrent();
      load();
      return;
    }
    if (ended) {
      seekTo(0);
      video.play();
      return;
    }
    if (video.paused) video.play();
    else video.pause();
    poke();
  }

  function currentTarget() {
    return pendingSeek != null ? pendingSeek : video.currentTime;
  }

  function seekTo(seconds) {
    const d = video.duration;
    let t = Math.max(0, seconds);
    if (d > 0 && isFinite(d)) t = Math.min(t, Math.max(0, d - 1));
    pendingSeek = t;
    updateTime();
    clearTimeout(seekTimer);
    // Wait for the user to stop pressing before jumping, so holding the key doesn't restart downloads.
    seekTimer = setTimeout(() => {
      if (player && pendingSeek != null) player.seek(pendingSeek);
      pendingSeek = null;
    }, 450);
    ended = false;
    poke();
  }

  function seekBy(delta) {
    seekTo(currentTarget() + delta);
  }

  function updateTime() {
    const d = video.duration > 0 && isFinite(video.duration) ? video.duration : 0;
    const t = currentTarget();
    played.style.width = d ? ((t / d) * 100).toFixed(2) + '%' : '0';
    const end = player ? player.bufferedEnd() : 0;
    loaded.style.width = d ? Math.min(100, (end / d) * 100).toFixed(2) + '%' : '0';
    timeNow.textContent = formatDuration(t);
    timeEnd.textContent = formatDuration(d);
    status.textContent = video.paused ? 'מושהה' : speed !== 1 ? 'מהירות ' + speed + 'x' : '';
  }

  // ---- Options panel ----

  function openOptions() {
    clear(options);
    options.appendChild(h('div', { class: 'title small' }, 'אפשרויות ניגון'));
    options.appendChild(h('div', { class: 'muted' }, 'מהירות'));
    options.appendChild(
      h(
        'div',
        { class: 'row gap' },
        SPEEDS.map((s) =>
          button(
            s + 'x',
            () => {
              speed = s;
              Prefs.speed = s;
              video.playbackRate = s;
              openOptions();
            },
            { key: 'speed:' + s, selected: s === speed },
          ),
        ),
      ),
    );
    const row = h(
      'div',
      { class: 'row gap' },
      button(autoplay ? 'ניגון אוטומטי: פועל' : 'ניגון אוטומטי: כבוי', () => {
        autoplay = !autoplay;
        Prefs.autoplayNext = autoplay;
        openOptions();
      }, { key: 'autoplay' }),
    );
    if (index > 0) row.appendChild(button('הסרטון הקודם', () => (closeOptions(), go(-1)), { key: 'prev' }));
    if (index < queue.length - 1) row.appendChild(button('הסרטון הבא', () => (closeOptions(), go(1)), { key: 'next' }));
    options.appendChild(row);
    const tracks = player ? player.subtitles : [];
    if (tracks.length) {
      const current = player.selectedSubtitle;
      options.appendChild(h('div', { class: 'muted' }, 'כתוביות'));
      options.appendChild(
        h(
          'div',
          { class: 'row gap wrap' },
          button('כבוי', () => {
            player.selectSubtitle(null);
            Prefs.subtitlesOn = false;
            openOptions();
          }, { key: 'subs:off', selected: current == null }),
          tracks.map((t) =>
            button(t.label, () => {
              player.selectSubtitle(t.number);
              Prefs.subtitlesOn = true;
              openOptions();
            }, { key: 'subs:' + t.number, selected: current === t.number }),
          ),
        ),
      );
    }
    options.appendChild(h('div', { class: 'muted small' }, 'חזרה סוגרת את החלון'));
    const wasOpen = !options.classList.contains('hidden');
    const focusedKey = wasOpen && document.activeElement ? document.activeElement.dataset.key : null;
    options.classList.remove('hidden');
    const target = (focusedKey && options.querySelector('[data-key="' + focusedKey + '"]')) || options.querySelector('[data-key="speed:' + speed + '"]');
    Nav.focus(target);
    poke();
  }

  function closeOptions() {
    options.classList.add('hidden');
    el.focus();
    poke();
  }

  const optionsOpen = () => !options.classList.contains('hidden') || !nextBox.classList.contains('hidden');

  // ---- Next episode from another chat (offered, never played automatically) ----

  let suggestion = null;
  let suggestionAsked = false;

  function lookForNextEpisode() {
    if (suggestionAsked || index < queue.length - 1) return;
    suggestionAsked = true;
    const current = item();
    findNextEpisode(current).then((found) => {
      if (found && item() === current) suggestion = found;
    });
  }

  function offerNextEpisode() {
    const found = suggestion;
    if (!found) return false;
    clear(nextBox);
    nextBox.appendChild(h('div', { class: 'title small' }, 'הפרק הבא: ' + episodeLabel(found.video.ep)));
    nextBox.appendChild(h('div', { class: 'muted' }, found.video.title));
    nextBox.appendChild(h('div', { class: 'muted' }, found.sameChat ? "נמצא בצ'אט הזה" : 'נמצא ב: ' + (found.chatTitle || "צ'אט אחר")));
    nextBox.appendChild(
      h(
        'div',
        { class: 'row gap' },
        button('נגן עכשיו', () => {
          nextBox.classList.add('hidden');
          queue.push(found.video);
          go(1);
        }, { key: 'next:play' }),
        button('לא תודה', () => closeNextBox(), { key: 'next:no' }),
      ),
    );
    nextBox.classList.remove('hidden');
    Nav.focus(nextBox.querySelector('[data-key="next:play"]'));
    poke();
    return true;
  }

  function closeNextBox() {
    nextBox.classList.add('hidden');
    el.focus();
    poke();
  }

  // ---- Keys ----

  screen.onKey = (e) => {
    if (optionsOpen()) return false;
    const code = e.keyCode;
    switch (code) {
      case KEY.ENTER:
        if (!e.repeat && !enterDownAt) {
          enterDownAt = Date.now();
          longHandled = false;
          enterTimer = setTimeout(() => {
            longHandled = true;
            openOptions();
          }, 650);
        }
        return true;
      case KEY.PLAY_PAUSE:
        if (!e.repeat) togglePlay();
        return true;
      case KEY.PLAY:
        video.play();
        poke();
        return true;
      case KEY.PAUSE:
        video.pause();
        poke();
        return true;
      case KEY.RIGHT:
      case KEY.FAST_FORWARD:
        seekBy(e.repeat ? SEEK_FAST / 3 : SEEK_STEP);
        return true;
      case KEY.LEFT:
      case KEY.REWIND:
        seekBy(e.repeat ? -SEEK_FAST / 3 : -SEEK_STEP);
        return true;
      case KEY.DOWN:
        if (!e.repeat) openOptions();
        return true;
      case KEY.UP:
        poke();
        return true;
      case KEY.NEXT:
      case KEY.CHANNEL_DOWN:
        if (!e.repeat) go(1);
        return true;
      case KEY.PREVIOUS:
      case KEY.CHANNEL_UP:
        if (!e.repeat) go(-1);
        return true;
      default:
        return false;
    }
  };

  screen.onKeyUp = (e) => {
    if (e.keyCode !== KEY.ENTER || !enterDownAt) return false;
    clearTimeout(enterTimer);
    enterDownAt = 0;
    if (!longHandled) togglePlay();
    longHandled = false;
    return true;
  };

  screen.onBack = () => {
    if (!nextBox.classList.contains('hidden')) {
      closeNextBox();
      return true;
    }
    if (optionsOpen()) {
      closeOptions();
      return true;
    }
    return false;
  };

  // ---- Video events ----

  video.addEventListener('waiting', () => loader.classList.remove('hidden'));
  video.addEventListener('playing', () => loader.classList.add('hidden'));
  video.addEventListener('canplay', () => loader.classList.add('hidden'));
  video.addEventListener('pause', () => poke());
  video.addEventListener('ended', () => {
    saveProgress(true);
    ended = true;
    if (autoplay && index < queue.length - 1) go(1);
    else if (!offerNextEpisode()) poke();
  });

  let tick = 0;
  // Subtitles: checked often so lines appear on time.
  let shownSubs = '';
  const subsClock = setInterval(() => {
    const lines = player && !error ? player.subtitleLines() : null;
    const text = lines ? lines.join('|') : '';
    if (text !== shownSubs) {
      shownSubs = text;
      clear(subs);
      if (lines) lines.forEach((l) => subs.appendChild(h('div', { class: 'subs-line' }, h('span', null, l))));
    }
    subs.classList.toggle('raised', !overlay.classList.contains('faded'));
  }, 150);

  const clock = setInterval(() => {
    updateTime();
    const idle = Date.now() - lastInteraction > OVERLAY_TIMEOUT_MS;
    overlay.classList.toggle('faded', idle && !video.paused && !optionsOpen() && !error);
    if (++tick % 20 === 0 && !video.paused) saveProgress(false);
    const d = video.duration;
    if (d > 0 && isFinite(d) && video.currentTime / d > 0.8 && !error) lookForNextEpisode();
  }, 500);

  screen.onShow = (first) => {
    el.tabIndex = -1;
    el.focus();
    if (first) load();
  };
  // TDLib crashed and the app is about to reload: keep the position for "המשך צפייה".
  const offRecovering = Td.on('recovering', () => saveProgress(false));
  screen.destroy = () => {
    offRecovering();
    clearInterval(clock);
    clearInterval(subsClock);
    clearTimeout(seekTimer);
    stopCurrent();
  };
  return screen;
}

/** Hebrew if the file has it; otherwise the track the file marks as default or forced; otherwise none. */
function defaultSubtitle(tracks) {
  if (!tracks.length || !Prefs.subtitlesOn) return null;
  const pick = tracks.find((t) => t.hebrew) || tracks.find((t) => t.forced) || tracks.find((t) => t.isDefault);
  return pick ? pick.number : null;
}
