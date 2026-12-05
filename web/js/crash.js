// TDLib crashes on the TV (a fault in the TV's WebAssembly engine, not in the saved data): record each one and
// reload, so the user is back in a few seconds. Repeated crashes in a short time stop reloading (no loop).
import { BUILD } from './build.js';

const KEY = 'teletv.crashes';
const KEEP = 10;
const WINDOW_MS = 5 * 60 * 1000;
const MAX_IN_WINDOW = 3;

export const Crash = {
  list() {
    try {
      const list = JSON.parse(localStorage.getItem(KEY) || '[]');
      return Array.isArray(list) ? list : [];
    } catch (e) {
      return [];
    }
  },

  /** Saves the crash and returns true if the app should reload by itself. */
  record(error) {
    const list = Crash.list();
    list.push({ at: Date.now(), build: BUILD, error: errorText(error).slice(0, 1500), screen: visibleScreen(), uptimeSec: Math.round(performance.now() / 1000) });
    try {
      localStorage.setItem(KEY, JSON.stringify(list.slice(-KEEP)));
    } catch (e) {
      // Storage full: still recover.
    }
    const recent = list.filter((c) => Date.now() - c.at < WINDOW_MS);
    return recent.length < MAX_IN_WINDOW;
  },

  last() {
    const list = Crash.list();
    return list.length ? list[list.length - 1] : null;
  },
};

export function errorText(error) {
  if (!error) return '';
  if (typeof error === 'string') return error;
  const message = String(error.message || error);
  const stack = error.stack ? String(error.stack) : '';
  // A stack starts with "Error: <message>"; keep the message once.
  return stack.includes(message) ? stack.slice(0, 1500) : message + (stack ? '\n' + stack.slice(0, 800) : '');
}

function visibleScreen() {
  try {
    const screens = document.querySelectorAll('#app .screen');
    const top = screens[screens.length - 1];
    if (!top) return '';
    const title = top.querySelector('.title');
    if (top.querySelector('video')) return 'player: ' + ((title && title.textContent) || '');
    return (title && title.textContent) || '';
  } catch (e) {
    return '';
  }
}
