// Screen stack, remote-control keys and spatial (D-pad) focus navigation.

export const KEY = {
  LEFT: 37,
  UP: 38,
  RIGHT: 39,
  DOWN: 40,
  ENTER: 13,
  BACK: 10009, // Samsung remote
  ESC: 27,
  BACKSPACE: 8,
  PLAY_PAUSE: 10252,
  PLAY: 415,
  PAUSE: 19,
  STOP: 413,
  FAST_FORWARD: 417,
  REWIND: 412,
  NEXT: 10233,
  PREVIOUS: 10232,
  CHANNEL_UP: 427,
  CHANNEL_DOWN: 428,
  IME_DONE: 65376,
  IME_CANCEL: 65385,
};

const LONG_PRESS_MS = 650;
const stack = [];
let root = null;

/**
 * A screen is { el, onShow?(first), onHide?(), onBack?() -> bool, onKey?(event) -> bool, destroy?() }.
 * The last focused element's data-key is remembered so going back lands where you were.
 */
export const Nav = {
  init(container) {
    root = container;
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('keyup', onKeyUp, true);
    registerTvKeys();
  },

  get current() {
    return stack[stack.length - 1] || null;
  },

  push(screen) {
    const prev = Nav.current;
    if (prev) hide(prev);
    stack.push(screen);
    show(screen, true);
  },

  replaceAll(screen) {
    while (stack.length) {
      const s = stack.pop();
      hide(s);
      s.el.remove();
      if (s.destroy) s.destroy();
    }
    Nav.push(screen);
  },

  pop() {
    if (stack.length <= 1) {
      exitApp();
      return;
    }
    const s = stack.pop();
    hide(s);
    s.el.remove();
    if (s.destroy) s.destroy();
    show(Nav.current, false);
  },

  /** Focuses the remembered element of the current screen, or the first focusable one. */
  restoreFocus() {
    const s = Nav.current;
    if (!s) return;
    const scope = focusScope();
    let target = null;
    if (s.focusKey) target = scope.querySelector('.focusable[data-key="' + cssEscape(s.focusKey) + '"]');
    if (!target || !isVisible(target)) target = firstFocusable(scope);
    if (target) focus(target);
  },

  focus,
  focusFirst(scope) {
    const t = firstFocusable(scope || focusScope());
    if (t) focus(t);
  },
};

function show(screen, first) {
  if (!screen.el.isConnected) root.appendChild(screen.el);
  screen.el.classList.remove('hidden');
  if (screen.onShow) screen.onShow(first);
  setTimeout(() => {
    if (!focusScope().contains(document.activeElement) || document.activeElement === document.body) Nav.restoreFocus();
  });
}

function hide(screen) {
  const active = document.activeElement;
  if (active && screen.el.contains(active) && active.dataset.key) screen.focusKey = active.dataset.key;
  screen.el.classList.add('hidden');
  if (screen.onHide) screen.onHide();
}

function exitApp() {
  try {
    if (window.tizen && window.tizen.application) window.tizen.application.getCurrentApplication().exit();
  } catch (e) {
    // Not on a TV.
  }
}

function registerTvKeys() {
  try {
    const input = window.tizen && window.tizen.tvinputdevice;
    if (!input) return;
    [
      'MediaPlayPause',
      'MediaPlay',
      'MediaPause',
      'MediaStop',
      'MediaFastForward',
      'MediaRewind',
      'MediaTrackNext',
      'MediaTrackPrevious',
      'ChannelUp',
      'ChannelDown',
    ].forEach((k) => {
      try {
        input.registerKey(k);
      } catch (e) {
        // Key not available on this remote.
      }
    });
  } catch (e) {
    // Not on a TV.
  }
}

// ---- Keys ----

let enterDownAt = 0;
let enterTimer = null;
let longFired = false;

function isBack(code) {
  return code === KEY.BACK || code === KEY.ESC || (code === KEY.BACKSPACE && !isTextInput(document.activeElement));
}

function isTextInput(el) {
  return el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA');
}

function onKeyDown(e) {
  const screen = Nav.current;
  if (!screen) return;
  const code = e.keyCode;

  if (screen.onKey && screen.onKey(e)) {
    e.preventDefault();
    return;
  }

  let active = document.activeElement;
  if (isTextInput(active)) {
    // The text field sits inside a focusable box; OK on the box opens the keyboard.
    const box = active.closest('.focusable');
    const leave = () => {
      active.blur();
      if (box) focus(box);
      active = box;
    };
    if (code === KEY.ENTER || code === KEY.IME_DONE) {
      e.preventDefault();
      const input = active;
      leave();
      input.dispatchEvent(new CustomEvent('submit'));
      return;
    }
    if (code === KEY.IME_CANCEL || isBack(code)) {
      e.preventDefault();
      leave();
      return;
    }
    // Left and right edit the text; up and down leave the field.
    if (code === KEY.LEFT || code === KEY.RIGHT) return;
    if (code === KEY.UP || code === KEY.DOWN) leave();
  }

  if (isBack(code)) {
    e.preventDefault();
    if (e.repeat) return;
    if (screen.onBack && screen.onBack()) return;
    Nav.pop();
    return;
  }

  switch (code) {
    case KEY.LEFT:
    case KEY.RIGHT:
    case KEY.UP:
    case KEY.DOWN:
      e.preventDefault();
      move(code);
      return;
    case KEY.ENTER:
      e.preventDefault();
      if (e.repeat) return;
      if (!active || !active.classList.contains('focusable')) {
        Nav.restoreFocus();
        return;
      }
      enterDownAt = Date.now();
      longFired = false;
      clearTimeout(enterTimer);
      enterTimer = setTimeout(() => {
        if (!enterDownAt) return;
        longFired = true;
        enterDownAt = 0;
        active.dispatchEvent(new CustomEvent('longpress'));
      }, LONG_PRESS_MS);
      return;
    default:
      return;
  }
}

function onKeyUp(e) {
  if (e.keyCode !== KEY.ENTER) return;
  const screen = Nav.current;
  if (screen && screen.onKeyUp && screen.onKeyUp(e)) return;
  clearTimeout(enterTimer);
  if (!enterDownAt) return;
  enterDownAt = 0;
  if (longFired) return;
  const active = document.activeElement;
  if (active && active.classList.contains('focusable')) {
    if (isTextInput(active)) {
      active.focus();
      return;
    }
    active.click();
  }
}

// ---- Spatial navigation ----

function focusScope() {
  const s = Nav.current;
  if (!s) return document.body;
  const modal = s.el.querySelector('.modal:not(.hidden)');
  return modal || s.el;
}

function isVisible(el) {
  if (!el.isConnected) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && el.offsetParent !== null;
}

function candidates(scope) {
  return Array.from(scope.querySelectorAll('.focusable')).filter(isVisible);
}

function firstFocusable(scope) {
  return candidates(scope)[0] || null;
}

function focus(el) {
  if (!el) return;
  el.focus({ preventScroll: true });
  scrollIntoView(el);
  const s = Nav.current;
  if (s && el.dataset.key) s.focusKey = el.dataset.key;
}

function scrollIntoView(el) {
  // Rows scroll sideways inside their own container; the page scrolls vertically.
  const row = el.closest('.hscroll');
  if (row) {
    const r = el.getBoundingClientRect();
    const c = row.getBoundingClientRect();
    if (r.left < c.left + 20) row.scrollLeft -= c.left + 20 - r.left;
    else if (r.right > c.right - 20) row.scrollLeft += r.right - (c.right - 20);
  }
  const page = el.closest('.scroll');
  if (page) {
    const r = el.getBoundingClientRect();
    const c = page.getBoundingClientRect();
    const margin = c.height * 0.18;
    const y = r.top - c.top + page.scrollTop;
    // Items near the top of the page: show the page from its start, header included.
    if (y + r.height < c.height * 0.6) page.scrollTop = 0;
    else if (r.top < c.top + margin) page.scrollTop -= c.top + margin - r.top;
    else if (r.bottom > c.bottom - margin) page.scrollTop += r.bottom - (c.bottom - margin);
    if (el.dataset.top === '1') page.scrollTop = 0;
  }
}

function move(code) {
  const scope = focusScope();
  const current = document.activeElement;
  if (!current || !scope.contains(current) || !current.classList.contains('focusable')) {
    Nav.restoreFocus();
    return;
  }
  const from = current.getBoundingClientRect();
  const fx = from.left + from.width / 2;
  const fy = from.top + from.height / 2;
  let best = null;
  let bestScore = Infinity;
  for (const el of candidates(scope)) {
    if (el === current) continue;
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    let primary;
    let secondary;
    switch (code) {
      // Left and right stay in the same row: at the end of a row focus stays put instead of
      // jumping to whatever lies in that direction higher or lower on the screen.
      case KEY.LEFT:
        if (r.right > from.left + 2 && x >= fx) continue;
        if (!sameRow(from, r)) continue;
        primary = from.left - r.right;
        secondary = Math.abs(y - fy);
        break;
      case KEY.RIGHT:
        if (r.left < from.right - 2 && x <= fx) continue;
        if (!sameRow(from, r)) continue;
        primary = r.left - from.right;
        secondary = Math.abs(y - fy);
        break;
      case KEY.UP:
        if (r.bottom > from.top + 2 && y >= fy) continue;
        primary = from.top - r.bottom;
        secondary = Math.abs(x - fx);
        break;
      default:
        if (r.top < from.bottom - 2 && y <= fy) continue;
        primary = r.top - from.bottom;
        secondary = Math.abs(x - fx);
        break;
    }
    const score = Math.max(0, primary) + secondary * 2;
    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
  }
  if (best) focus(best);
  else if (code === KEY.UP) {
    const page = current.closest('.scroll');
    if (page) page.scrollTop = 0;
  }
  if (best) best.dispatchEvent(new CustomEvent('focused', { bubbles: true }));
}

/** True when two boxes share at least 40% of the shorter one's height (same row on screen). */
function sameRow(a, b) {
  const overlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return overlap >= 0.4 * Math.min(a.height, b.height);
}

function cssEscape(s) {
  return window.CSS && CSS.escape ? CSS.escape(s) : String(s).replace(/["\\]/g, '\\$&');
}
