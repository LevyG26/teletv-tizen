// A chat's episodes arranged by series and season, sorted by episode number (not upload order).
import { Prefs } from '../prefs.js';
import { h, clear, button, videoCard, spinner, sectionTitle } from '../ui.js';
import { Nav } from '../nav.js';
import { VideoPager } from '../pagers.js';
import { groupSeries, seriesOrder, episodeLabel } from '../episodes.js';
import { playerScreen } from './player.js';

const MAX_VIDEOS = 1500;

export function seriesScreen(chat) {
  const scroll = h('div', { class: 'scroll page' });
  const el = h('div', { class: 'screen' }, scroll);
  const screen = { el };
  const pager = new VideoPager(chat.id, '', chat.isProtected);
  let items = [];
  let groups = [];
  let seriesIndex = 0;
  let season = null;
  let loading = true;
  let closed = false;
  let renderTimer = null;

  // Load the whole chat: episodes can be spread over years of messages.
  async function loadAll() {
    while (!closed && pager.hasMore && items.length < MAX_VIDEOS) {
      try {
        const page = await pager.nextPage(100);
        if (closed) return;
        items = items.concat(page);
      } catch (e) {
        break;
      }
      scheduleRender();
    }
    loading = false;
    if (!closed) render();
  }

  function scheduleRender() {
    if (renderTimer) return;
    renderTimer = setTimeout(() => {
      renderTimer = null;
      render();
    }, 400);
  }

  function seriesLabel(s) {
    return s.name || chat.title;
  }

  function render() {
    const top = scroll.scrollTop;
    const active = document.activeElement;
    const hadFocus = el.contains(active);
    if (hadFocus && active.dataset.key) screen.focusKey = active.dataset.key;
    groups = groupSeries(items).filter((s) => s.count >= 2);
    if (seriesIndex >= groups.length) seriesIndex = 0;
    const current = groups[seriesIndex];
    if (current && (season == null || !current.seasons.has(season))) season = current.seasons.keys().next().value;

    clear(scroll);
    scroll.appendChild(
      h(
        'div',
        { class: 'header' },
        h(
          'div',
          { class: 'header-text' },
          h('div', { class: 'title one-line' }, current ? seriesLabel(current) : chat.title),
          h('div', { class: 'muted' }, loading ? 'אוסף פרקים מהצ\'אט… (' + items.length + ' סרטונים)' : chat.title + ' · תצוגת סדרות'),
        ),
        loading ? spinner(28) : null,
      ),
    );

    if (groups.length > 1) {
      scroll.appendChild(sectionTitle('סדרות בצ\'אט'));
      scroll.appendChild(
        h(
          'div',
          { class: 'hscroll chips' },
          groups.map((s, i) =>
            button(seriesLabel(s) + ' (' + s.count + ')', () => {
              seriesIndex = i;
              season = null;
              screen.focusKey = 'series:' + i;
              render();
            }, { key: 'series:' + i, selected: i === seriesIndex }),
          ),
        ),
      );
    }

    if (!current) {
      scroll.appendChild(h('div', { class: 'list-footer muted big' }, loading ? '' : 'לא נמצאו פרקים ממוספרים בצ\'אט הזה'));
      finish(top, hadFocus);
      return;
    }

    if (current.seasons.size > 1) {
      scroll.appendChild(
        h(
          'div',
          { class: 'hscroll chips' },
          [...current.seasons.keys()].map((n) =>
            button('עונה ' + n, () => {
              season = n;
              screen.focusKey = 'season:' + n;
              render();
            }, { key: 'season:' + n, selected: n === season }),
          ),
        ),
      );
    }

    const episodes = current.seasons.get(season) || [];
    scroll.appendChild(sectionTitle((current.seasons.size > 1 ? 'עונה ' + season + ' · ' : '') + episodes.length + ' פרקים'));
    scroll.appendChild(
      h(
        'div',
        { class: 'grid cols-4' },
        episodes.map((v) =>
          videoCard(v, Prefs.progress(v.chatId, v.messageId), 'e:' + v.messageId, () => play(v), episodeLabel(v.ep)),
        ),
      ),
    );
    finish(top, hadFocus);
  }

  function finish(top, hadFocus) {
    scroll.scrollTop = top;
    if (!screen.focusKey) {
      const first = scroll.querySelector('.video-card');
      if (first) screen.focusKey = first.dataset.key;
    }
    if (hadFocus || !el.contains(document.activeElement)) setTimeout(() => Nav.restoreFocus());
  }

  function play(v) {
    const order = seriesOrder(items, v) || [v];
    Nav.push(playerScreen(order, Math.max(0, order.indexOf(v))));
  }

  screen.onShow = (first) => {
    if (first) {
      render();
      loadAll();
    } else render();
  };
  screen.destroy = () => {
    closed = true;
    clearTimeout(renderTimer);
  };
  return screen;
}
