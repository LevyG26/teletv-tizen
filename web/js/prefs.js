// Local settings, favorites and watch progress, kept in this TV's browser storage.

const listeners = new Set();

function read(key, fallback) {
  try {
    const raw = localStorage.getItem('teletv.' + key);
    return raw == null ? fallback : JSON.parse(raw);
  } catch (e) {
    return fallback;
  }
}

function write(key, value) {
  try {
    localStorage.setItem('teletv.' + key, JSON.stringify(value));
  } catch (e) {
    // Storage full or blocked: settings just won't persist.
  }
  listeners.forEach((fn) => fn());
}

let progressCache = null;

function progressAll() {
  if (!progressCache) progressCache = read('progress', {});
  return progressCache;
}

export const Prefs = {
  onChange(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },

  get autoplayNext() {
    return read('autoplay', true);
  },
  set autoplayNext(v) {
    write('autoplay', !!v);
  },

  /** Subtitles: false when the user turned them off; otherwise Hebrew (or the file's default) is shown. */
  get subtitlesOn() {
    return read('subtitles', true);
  },
  set subtitlesOn(v) {
    write('subtitles', !!v);
  },

  get speed() {
    return read('speed', 1);
  },
  set speed(v) {
    write('speed', v);
  },

  favorites() {
    return new Set(read('favorites', []));
  },

  toggleFavorite(chatId) {
    const set = Prefs.favorites();
    if (set.has(chatId)) set.delete(chatId);
    else set.add(chatId);
    write('favorites', Array.from(set));
  },

  progress(chatId, messageId) {
    const p = progressAll()[chatId + ':' + messageId];
    return p ? toProgress(p) : null;
  },

  saveProgress(chatId, messageId, title, positionMs, durationMs) {
    if (!(durationMs > 0)) return;
    const all = progressAll();
    all[chatId + ':' + messageId] = {
      p: Math.min(Math.max(0, Math.round(positionMs)), Math.round(durationMs)),
      d: Math.round(durationMs),
      t: Date.now(),
      n: title,
    };
    const keys = Object.keys(all);
    if (keys.length > 400) {
      keys
        .sort((a, b) => all[a].t - all[b].t)
        .slice(0, 100)
        .forEach((k) => delete all[k]);
    }
    write('progress', all);
  },

  removeProgress(chatId, messageId) {
    delete progressAll()[chatId + ':' + messageId];
    write('progress', progressAll());
  },

  continueWatching(limit = 20) {
    const all = progressAll();
    return Object.keys(all)
      .map((key) => {
        const [chatId, messageId] = key.split(':').map(Number);
        return { chatId, messageId, progress: toProgress(all[key]) };
      })
      .filter((e) => !e.progress.watched && e.progress.positionMs >= 15000)
      .sort((a, b) => b.progress.updatedAt - a.progress.updatedAt)
      .slice(0, limit);
  },

  clearHistory() {
    progressCache = {};
    write('progress', {});
  },

  clearAll() {
    progressCache = null;
    try {
      Object.keys(localStorage)
        .filter((k) => k.startsWith('teletv.') && k !== 'teletv.credentials')
        .forEach((k) => localStorage.removeItem(k));
    } catch (e) {
      // ignore
    }
    listeners.forEach((fn) => fn());
  },
};

function toProgress(p) {
  const positionMs = p.p || 0;
  const durationMs = p.d || 0;
  return {
    positionMs,
    durationMs,
    updatedAt: p.t || 0,
    title: p.n || '',
    watched: durationMs > 0 && positionMs >= durationMs * 0.92,
    fraction: durationMs > 0 ? Math.min(1, Math.max(0, positionMs / durationMs)) : 0,
  };
}
