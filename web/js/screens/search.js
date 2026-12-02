// Search across all chats: videos (including video files) or chats, filtered by chat type.
import { Td } from '../td.js';
import { Prefs } from '../prefs.js';
import { toChatItem, videoKey } from '../models.js';
import { h, clear, button, videoCard, chatCard, spinner, textInput } from '../ui.js';
import { Nav } from '../nav.js';
import { GlobalVideoSearch, SEARCH_SCOPES } from '../pagers.js';
import { playerScreen } from './player.js';
import { chatScreen } from './chat.js';

export function searchScreen() {
  const scroll = h('div', { class: 'scroll page' });
  const el = h('div', { class: 'screen' }, scroll);
  const screen = { el };
  const st = { query: '', mode: 'videos', scope: SEARCH_SCOPES[0], videos: [], chats: [], search: null, loading: false, error: null, searched: false, gen: 0 };

  const input = textInput("שם של סרטון, ערוץ או צ'אט", '', (text) => run(text), { key: 's:input' });
  const filters = h('div', { class: 'row gap wrap' });
  const grid = h('div', { class: 'grid cols-4' });
  const footer = h('div', { class: 'list-footer' });

  scroll.appendChild(h('div', { class: 'title' }, 'חיפוש'));
  scroll.appendChild(h('div', { class: 'row gap search-line' }, input, button('חפש', () => run(input.input.value.trim()), { key: 's:go' })));
  scroll.appendChild(filters);
  scroll.appendChild(grid);
  scroll.appendChild(footer);

  function renderFilters() {
    clear(filters);
    [
      ['videos', 'סרטונים'],
      ['chats', "צ'אטים"],
    ].forEach(([id, label]) =>
      filters.appendChild(
        button(label, () => {
          st.mode = id;
          renderFilters();
          run(st.query);
        }, { key: 's:mode:' + id, selected: st.mode === id }),
      ),
    );
    filters.appendChild(h('div', { class: 'spacer-24' }));
    SEARCH_SCOPES.forEach((s) =>
      filters.appendChild(
        button(s.label, () => {
          st.scope = s;
          renderFilters();
          run(st.query);
        }, { key: 's:scope:' + s.id, selected: st.scope === s }),
      ),
    );
  }

  function renderFooter() {
    clear(footer);
    const empty = st.mode === 'videos' ? !st.videos.length : !st.chats.length;
    if (st.loading) footer.appendChild(spinner(36));
    else if (st.error) footer.appendChild(h('span', { class: 'error' }, st.error));
    else if (!st.searched) footer.appendChild(h('span', { class: 'muted big' }, 'הקלד מה לחפש ולחץ חפש'));
    else if (empty) footer.appendChild(h('span', { class: 'muted big' }, 'לא נמצאו תוצאות'));
  }

  async function run(text) {
    if (!text) return;
    st.query = text;
    input.input.value = text;
    const gen = ++st.gen;
    st.videos = [];
    st.chats = [];
    st.error = null;
    st.searched = true;
    st.loading = false;
    clear(grid);
    if (st.mode === 'videos') {
      st.search = new GlobalVideoSearch(text, st.scope);
      loadMore();
      return;
    }
    st.search = null;
    st.loading = true;
    renderFooter();
    try {
      const ids = await Td.searchChats(text);
      const chats = (await Promise.all(ids.map((id) => Td.chat(id).then(toChatItem, () => null)))).filter(
        (c) => c && (!st.scope.kind || c.kind === st.scope.kind),
      );
      if (gen !== st.gen) return;
      st.chats = chats;
      const favorites = Prefs.favorites();
      chats.forEach((c) => grid.appendChild(chatCard(c, favorites.has(c.id), 'c:' + c.id, () => Nav.push(chatScreen(c)), () => Prefs.toggleFavorite(c.id))));
    } catch (e) {
      if (gen === st.gen) st.error = 'החיפוש נכשל: ' + e.message;
    } finally {
      if (gen === st.gen) {
        st.loading = false;
        renderFooter();
      }
    }
  }

  async function loadMore() {
    const s = st.search;
    if (!s || st.loading || !s.hasMore) return;
    const gen = st.gen;
    st.loading = true;
    renderFooter();
    try {
      const page = await s.nextPage();
      if (gen !== st.gen) return;
      const start = st.videos.length;
      st.videos = st.videos.concat(page);
      page.forEach((v, i) => {
        const index = start + i;
        const card = videoCard(
          v,
          Prefs.progress(v.chatId, v.messageId),
          's:' + videoKey(v),
          () => Nav.push(playerScreen(st.videos.slice(), index)),
          s.chatTitle(v.chatId),
        );
        card.dataset.index = String(index);
        grid.appendChild(card);
      });
    } catch (e) {
      if (gen === st.gen) st.error = 'החיפוש נכשל: ' + e.message;
    } finally {
      if (gen === st.gen) {
        st.loading = false;
        renderFooter();
        if (!st.error && s.hasMore && st.videos.length < 24) loadMore();
      }
    }
  }

  grid.addEventListener('focused', (e) => {
    if (st.mode !== 'videos') return;
    const index = Number(e.target.dataset.index || 0);
    if (index >= st.videos.length - 8) loadMore();
  });

  renderFilters();
  renderFooter();
  screen.focusKey = 's:input';
  return screen;
}
