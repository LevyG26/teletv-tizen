// A chat's videos, newest first, with search inside the chat.
import { Prefs } from '../prefs.js';
import { h, clear, button, videoCard, spinner, textInput } from '../ui.js';
import { Nav } from '../nav.js';
import { VideoPager } from '../pagers.js';
import { playerScreen } from './player.js';
import { seriesScreen } from './series.js';
import { groupSeries } from '../episodes.js';

export function chatScreen(chat) {
  const scroll = h('div', { class: 'scroll page' });
  const el = h('div', { class: 'screen' }, scroll);
  const screen = { el };
  let query = '';
  let pager = null;
  let items = [];
  let loading = false;
  let error = null;
  let searchOpen = false;
  let hasSeries = false;

  const subtitle = h('div', { class: 'muted' });
  const actions = h('div', { class: 'row gap' });
  const searchRow = h('div', { class: 'search-row' });
  const grid = h('div', { class: 'grid cols-4' });
  const footer = h('div', { class: 'list-footer' });

  scroll.appendChild(
    h(
      'div',
      { class: 'header' },
      h('div', { class: 'header-text' }, h('div', { class: 'title one-line' }, chat.title), subtitle),
      actions,
    ),
  );
  scroll.appendChild(searchRow);
  scroll.appendChild(grid);
  scroll.appendChild(footer);

  function renderHeader() {
    subtitle.textContent = query ? 'תוצאות חיפוש עבור "' + query + '"' : chat.kind;
    clear(actions);
    if (hasSeries) actions.appendChild(button('תצוגת סדרות', () => Nav.push(seriesScreen(chat)), { key: 'c:series' }));
    if (query) actions.appendChild(button('נקה חיפוש', () => runSearch(''), { key: 'c:clear' }));
    actions.appendChild(button(searchOpen ? 'סגור חיפוש' : 'חיפוש', toggleSearch, { key: 'c:search' }));
    clear(searchRow);
    if (searchOpen) {
      const input = textInput('חיפוש בכיתובים ובשמות קבצים', query, (text) => runSearch(text), { key: 'c:input' });
      searchRow.appendChild(input);
    }
  }

  function toggleSearch() {
    searchOpen = !searchOpen;
    renderHeader();
    if (searchOpen) {
      const box = searchRow.querySelector('.input-box');
      Nav.focus(box);
      box.input.focus();
    } else Nav.focus(actions.querySelector('[data-key="c:search"]'));
  }

  function renderFooter() {
    clear(footer);
    if (loading) footer.appendChild(spinner(36));
    else if (error) footer.appendChild(h('div', { class: 'row gap' }, h('span', { class: 'error' }, error), button('נסה שוב', loadMore)));
    else if (!items.length && !pager.hasMore)
      footer.appendChild(h('span', { class: 'muted big' }, query ? 'לא נמצאו סרטונים' : 'אין סרטונים בצ\'אט הזה'));
  }

  function addCards(page, startIndex) {
    page.forEach((v, i) => {
      const index = startIndex + i;
      const card = videoCard(v, Prefs.progress(v.chatId, v.messageId), 'v:' + v.messageId, () => Nav.push(playerScreen(items.slice(), index)));
      card.dataset.index = String(index);
      grid.appendChild(card);
    });
  }

  async function loadMore() {
    const p = pager;
    if (loading || !p.hasMore) return;
    loading = true;
    error = null;
    renderFooter();
    try {
      const page = await p.nextPage();
      if (p !== pager) return;
      const start = items.length;
      items = items.concat(page);
      addCards(page, start);
      if (!hasSeries && !query && groupSeries(items).some((s) => s.count >= 3)) {
        hasSeries = true;
        renderHeader();
      }
      if (start === 0 && page.length) {
        const a = document.activeElement;
        if (!a || !el.contains(a) || !a.closest('.search-row')) Nav.focus(grid.firstChild);
      }
    } catch (e) {
      if (p === pager) error = 'הטעינה נכשלה: ' + e.message;
    } finally {
      if (p === pager) {
        loading = false;
        renderFooter();
        // Keep the grid filled past the bottom of the screen.
        if (!error && p.hasMore && items.length < 24) loadMore();
      }
    }
  }

  function runSearch(text) {
    query = text;
    searchOpen = false;
    pager = new VideoPager(chat.id, text, chat.isProtected);
    items = [];
    error = null;
    loading = false;
    clear(grid);
    scroll.scrollTop = 0;
    screen.focusKey = null;
    renderHeader();
    loadMore();
  }

  grid.addEventListener('focused', (e) => {
    const index = Number(e.target.dataset.index || 0);
    if (index >= items.length - 8) loadMore();
  });

  screen.onShow = (first) => {
    if (first) runSearch('');
    else {
      // Refresh watch progress on the cards.
      for (const card of Array.from(grid.children)) {
        const v = items[Number(card.dataset.index)];
        if (!v) continue;
        const fresh = videoCard(v, Prefs.progress(v.chatId, v.messageId), 'v:' + v.messageId, () =>
          Nav.push(playerScreen(items.slice(), Number(card.dataset.index))),
        );
        fresh.dataset.index = card.dataset.index;
        grid.replaceChild(fresh, card);
      }
    }
  };
  screen.onBack = () => {
    if (searchOpen) {
      toggleSearch();
      return true;
    }
    return false;
  };
  return screen;
}
