// Home: continue watching, favorites, Telegram folders and the chat grid.
import { Td } from '../td.js';
import { Prefs } from '../prefs.js';
import { toChatItem, toVideo, formatDuration } from '../models.js';
import { h, clear, button, chatCard, tdImage, progressStrip, sectionTitle, focusable, centerMessage, loadingMessage, spinner } from '../ui.js';
import { Nav } from '../nav.js';
import { chatScreen } from './chat.js';
import { searchScreen } from './search.js';
import { settingsScreen } from './settings.js';
import { playerScreen } from './player.js';

export const videoCache = new Map();

export function homeScreen() {
  const scroll = h('div', { class: 'scroll page' });
  const el = h('div', { class: 'screen' }, scroll);
  const state = { chats: [], loaded: false, error: null, folderId: null, folderChats: new Map() };
  const screen = { el };

  async function refresh() {
    try {
      const ids = await Td.chatIds(300);
      const chats = await Promise.all(ids.map((id) => Td.chat(id).then(toChatItem)));
      state.chats = chats;
      state.loaded = true;
      state.error = null;
    } catch (e) {
      if (!state.loaded) state.error = e.message || 'שגיאה לא ידועה';
    }
    render();
    if (state.folderId != null) loadFolder(state.folderId);
  }

  async function loadFolder(id) {
    try {
      const ids = await Td.chatIds(300, id);
      const chats = await Promise.all(ids.map((cid) => Td.chat(cid).then(toChatItem)));
      state.folderChats.set(id, chats);
    } catch (e) {
      if (!state.folderChats.has(id)) state.folderChats.set(id, []);
    }
    if (state.folderId === id) render();
  }

  function render() {
    const top = scroll.scrollTop;
    const hadFocus = el.contains(document.activeElement);
    clear(scroll);
    if (!state.loaded) {
      scroll.appendChild(
        state.error
          ? centerMessage("לא הצלחתי לטעון את הצ'אטים", state.error, button('נסה שוב', () => refresh()))
          : loadingMessage("טוען צ'אטים…"),
      );
      if (state.error) setTimeout(() => Nav.restoreFocus());
      return;
    }
    const favorites = Prefs.favorites();
    const continueList = Prefs.continueWatching();
    const favoriteChats = state.chats.filter((c) => favorites.has(c.id));
    const folders = Td.folders;
    const folder = folders.find((f) => f.id === state.folderId) || null;
    const shown = folder ? state.folderChats.get(folder.id) : state.chats;

    scroll.appendChild(
      h(
        'div',
        { class: 'header' },
        h('div', { class: 'brand' }, 'TeleTV'),
        button('חיפוש', () => Nav.push(searchScreen()), { key: 'h:search' }),
        button('הגדרות', () => Nav.push(settingsScreen()), { key: 'h:settings' }),
      ),
    );

    if (continueList.length) {
      scroll.appendChild(sectionTitle('המשך צפייה', 'לחיצה ארוכה על OK מסירה מהרשימה'));
      scroll.appendChild(h('div', { class: 'hscroll' }, continueList.map(continueCard)));
    }
    if (favoriteChats.length) {
      scroll.appendChild(sectionTitle('מועדפים'));
      scroll.appendChild(
        h(
          'div',
          { class: 'hscroll' },
          favoriteChats.map((c) => {
            const card = chatCard(c, true, 'f:' + c.id, () => Nav.push(chatScreen(c)), () => Prefs.toggleFavorite(c.id));
            card.classList.add('fixed-width');
            return card;
          }),
        ),
      );
    }
    if (folders.length) {
      scroll.appendChild(
        h(
          'div',
          { class: 'hscroll chips' },
          button("כל הצ'אטים", () => selectFolder(null), { key: 'folder:all', selected: !folder }),
          folders.map((f) => button(f.name, () => selectFolder(f.id), { key: 'folder:' + f.id, selected: folder && f.id === folder.id })),
        ),
      );
    }
    scroll.appendChild(sectionTitle(folder ? folder.name : "כל הצ'אטים", 'לחיצה ארוכה על OK מוסיפה למועדפים או מסירה מהם'));
    if (!shown) scroll.appendChild(h('div', { class: 'list-footer' }, spinner(36)));
    else if (!shown.length) scroll.appendChild(h('div', { class: 'list-footer muted' }, "אין צ'אטים בתיקייה הזו"));
    else
      scroll.appendChild(
        h(
          'div',
          { class: 'grid cols-5' },
          shown.map((c) => chatCard(c, favorites.has(c.id), 'a:' + c.id, () => Nav.push(chatScreen(c)), () => Prefs.toggleFavorite(c.id))),
        ),
      );

    scroll.scrollTop = top;
    if (!screen.focusKey) {
      const first = continueList[0];
      screen.focusKey = first ? 'c:' + first.chatId + ':' + first.messageId : state.chats[0] ? 'a:' + state.chats[0].id : null;
    }
    if (hadFocus || document.activeElement === document.body || !document.activeElement) setTimeout(() => Nav.restoreFocus());
  }

  function selectFolder(id) {
    state.folderId = id;
    screen.focusKey = id == null ? 'folder:all' : 'folder:' + id;
    render();
    if (id != null) loadFolder(id);
  }

  function continueCard(entry) {
    const key = entry.chatId + ':' + entry.messageId;
    const p = entry.progress;
    const thumb = h('div', { class: 'thumb' });
    const card = h(
      'div',
      { class: 'card continue-card' },
      thumb,
      h(
        'div',
        { class: 'card-body' },
        h('div', { class: 'video-title one-line' }, p.title),
        h('div', { class: 'video-meta' }, 'נותרו ' + formatDuration((p.durationMs - p.positionMs) / 1000)),
      ),
    );
    const fill = (video) => {
      clear(thumb);
      thumb.appendChild(tdImage(video ? video.thumb : null, video ? video.thumbMini : null, 'fill'));
      thumb.appendChild(progressStrip(p.fraction));
    };
    fill(videoCache.get(key));
    if (!videoCache.has(key)) {
      (async () => {
        try {
          const message = await Td.message(entry.chatId, entry.messageId);
          const chat = await Td.chat(entry.chatId);
          const video = toVideo(message, !!chat.has_protected_content);
          if (!video) {
            Prefs.removeProgress(entry.chatId, entry.messageId);
            return;
          }
          videoCache.set(key, video);
          fill(video);
        } catch (e) {
          if (e.code === 400 || e.code === 404) Prefs.removeProgress(entry.chatId, entry.messageId);
        }
      })();
    }
    return focusable(
      card,
      'c:' + key,
      () => {
        const video = videoCache.get(key);
        if (video) Nav.push(playerScreen([video], 0));
      },
      () => {
        // Remove from "continue watching" and free what the video takes on the TV.
        Prefs.removeProgress(entry.chatId, entry.messageId);
        const video = videoCache.get(key);
        videoCache.delete(key);
        if (video) Td.deleteFile(video.fileId);
      },
    );
  }

  const offPrefs = Prefs.onChange(() => {
    if (!el.classList.contains('hidden')) render();
  });
  const offFolders = Td.on('folders', () => render());

  screen.onShow = (first) => {
    if (first) refresh();
    else render();
  };
  screen.destroy = () => {
    offPrefs();
    offFolders();
  };
  return screen;
}
