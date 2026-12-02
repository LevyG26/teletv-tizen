// DOM helpers and shared components (buttons, cards, images, messages).
import { Td } from './td.js';
import { formatBytes, formatDate, formatDuration } from './models.js';

export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children) {
    if (c == null || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
}

export function clear(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
}

/** A focusable element: OK runs onClick, a long press of OK runs onLongPress. */
export function focusable(el, key, onClick, onLongPress) {
  el.classList.add('focusable');
  el.tabIndex = -1;
  if (key) el.dataset.key = key;
  if (onClick) el.addEventListener('click', onClick);
  if (onLongPress) el.addEventListener('longpress', onLongPress);
  return el;
}

export function button(text, onClick, opts = {}) {
  const el = h('div', { class: 'btn' + (opts.selected ? ' selected' : '') + (opts.cls ? ' ' + opts.cls : '') }, text);
  return focusable(el, opts.key || null, onClick);
}

/** A text field: OK opens the TV keyboard, OK/Done on the keyboard calls onSubmit(value). */
export function textInput(placeholder, value, onSubmit, opts = {}) {
  const input = h('input', {
    type: opts.password ? 'password' : 'text',
    placeholder,
    dir: 'auto',
    autocomplete: 'off',
    spellcheck: 'false',
  });
  input.value = value || '';
  input.addEventListener('submit', () => onSubmit(input.value.trim()));
  const box = h('div', { class: 'input-box' }, input);
  focusable(box, opts.key || null, () => input.focus());
  box.input = input;
  return box;
}

export function spinner(size = 36) {
  return h('div', { class: 'spinner', style: { width: size + 'rem', height: size + 'rem' } });
}

export function centerMessage(title, detail, ...actions) {
  return h(
    'div',
    { class: 'center-message' },
    title === null ? null : h('div', { class: 'center-title' }, title),
    detail ? h('div', { class: 'center-detail' }, detail) : null,
    actions.length ? h('div', { class: 'row gap' }, actions) : null,
  );
}

export function loadingMessage(title) {
  return h('div', { class: 'center-message' }, spinner(56), h('div', { class: 'center-title small' }, title));
}

// ---- Images ----

const urlCache = new Map();
const queue = [];
let active = 0;
const MAX_ACTIVE = 4;

async function loadUrl(file) {
  const cached = urlCache.get(file.id);
  if (cached) return cached;
  let f = file;
  if (!f.local || !f.local.is_downloading_completed) {
    f = await Td.send({ '@type': 'downloadFile', file_id: file.id, priority: 1, offset: 0, limit: 0, synchronous: true });
  }
  if (!f.local || !f.local.is_downloading_completed) throw new Error('not downloaded');
  const part = await Td.send({ '@type': 'readFile', file_id: f.id });
  const url = URL.createObjectURL(part.data);
  urlCache.set(file.id, url);
  if (urlCache.size > 600) {
    const oldest = urlCache.keys().next().value;
    URL.revokeObjectURL(urlCache.get(oldest));
    urlCache.delete(oldest);
  }
  return url;
}

function pump() {
  while (active < MAX_ACTIVE && queue.length) {
    const job = queue.shift();
    if (!job.img.isConnected) continue;
    active++;
    loadUrl(job.file)
      .then((url) => {
        job.img.src = url;
        job.img.classList.add('loaded');
      })
      .catch(() => {})
      .finally(() => {
        active--;
        pump();
      });
  }
}

const observer =
  'IntersectionObserver' in window
    ? new IntersectionObserver(
        (entries) => {
          for (const e of entries) {
            if (!e.isIntersecting) continue;
            observer.unobserve(e.target);
            const job = e.target._job;
            if (job) {
              queue.push(job);
              pump();
            }
          }
        },
        { rootMargin: '400px' },
      )
    : null;

/** An image of a Telegram file, with the blurred mini thumbnail shown until it loads. */
export function tdImage(file, mini, cls = '') {
  const wrap = h('div', { class: 'tdimg ' + cls });
  if (mini) wrap.appendChild(h('img', { class: 'mini', src: 'data:image/jpeg;base64,' + mini, alt: '' }));
  if (file) {
    const img = h('img', { class: 'full', alt: '' });
    wrap.appendChild(img);
    const cached = urlCache.get(file.id);
    if (cached) {
      img.src = cached;
      img.classList.add('loaded');
    } else {
      img._job = { file, img };
      if (observer) observer.observe(img);
      else {
        queue.push(img._job);
        pump();
      }
    }
  }
  return wrap;
}

// ---- Cards ----

export function progressStrip(fraction) {
  return h('div', { class: 'strip' }, h('div', { class: 'strip-fill', style: { width: (fraction * 100).toFixed(1) + '%' } }));
}

export function chatCard(chat, favorite, key, onOpen, onLong) {
  const avatar = h('div', { class: 'avatar' });
  if (chat.photo || chat.photoMini) avatar.appendChild(tdImage(chat.photo, chat.photoMini, 'fill'));
  else avatar.appendChild(h('span', { class: 'avatar-letter' }, chat.title.slice(0, 1)));
  const card = h(
    'div',
    { class: 'card chat-card' },
    avatar,
    h('div', { class: 'chat-title' }, chat.title),
    h('div', { class: 'chat-kind' + (favorite ? ' accent' : '') }, favorite ? chat.kind + ', במועדפים' : chat.kind),
  );
  return focusable(card, key, onOpen, onLong);
}

export function videoCard(video, progress, key, onOpen, subtitle) {
  const thumb = h('div', { class: 'thumb' }, tdImage(video.thumb, video.thumbMini, 'fill'));
  if (video.durationSec > 0) thumb.appendChild(h('div', { class: 'badge bottom-end' }, formatDuration(video.durationSec)));
  if (progress) {
    if (progress.watched) thumb.appendChild(h('div', { class: 'badge top-end' }, 'נצפה'));
    thumb.appendChild(progressStrip(progress.fraction));
  }
  const meta = [h('span', null, formatDate(video.date))];
  if (video.size > 0) meta.push(h('span', { dir: 'ltr' }, formatBytes(video.size)));
  const card = h(
    'div',
    { class: 'card video-card' },
    thumb,
    h(
      'div',
      { class: 'card-body' },
      h('div', { class: 'video-title' }, video.title),
      subtitle ? h('div', { class: 'video-sub' }, subtitle) : null,
      h('div', { class: 'video-meta' }, meta),
    ),
  );
  return focusable(card, key, onOpen);
}

export function sectionTitle(text, hint) {
  return h('div', { class: 'section' }, h('span', { class: 'section-title' }, text), hint ? h('span', { class: 'section-hint' }, hint) : null);
}
