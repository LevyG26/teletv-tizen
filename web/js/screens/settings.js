// Settings: storage, playback, history, account, version.
import { Td } from '../td.js';
import { Prefs } from '../prefs.js';
import { BUILD } from '../build.js';
import { formatBytes, formatDate } from '../models.js';
import { Crash } from '../crash.js';
import { h, clear, focusable } from '../ui.js';
import { Nav } from '../nav.js';

export function settingsScreen() {
  const scroll = h('div', { class: 'scroll page narrow' });
  const el = h('div', { class: 'screen' }, scroll);
  const screen = { el };
  const st = { cache: null, cleaning: false, historyCleared: false, confirmLogout: false };

  function row(key, title, value, onClick, supporting) {
    return focusable(
      h(
        'div',
        { class: 'setting' },
        h('div', { class: 'setting-text' }, h('div', { class: 'setting-title' }, title), supporting ? h('div', { class: 'setting-sub' }, supporting) : null),
        value ? h('div', { class: 'setting-value' }, value) : null,
      ),
      key,
      onClick,
    );
  }

  function render() {
    clear(scroll);
    scroll.appendChild(h('div', { class: 'title' }, 'הגדרות'));
    scroll.appendChild(h('div', { class: 'section-title spaced' }, 'אחסון'));
    scroll.appendChild(
      row(
        'clean',
        'ניקוי קבצים שמורים עכשיו',
        st.cleaning ? 'מנקה…' : st.cache == null ? '' : formatBytes(st.cache),
        async () => {
          if (st.cleaning) return;
          st.cleaning = true;
          render();
          try {
            await Td.clearCache();
          } catch (e) {
            // ignore
          }
          st.cleaning = false;
          await loadCache();
        },
        'תמונות ממוזערות ונתונים שנשמרו בטלוויזיה. סרטונים לא נשמרים: הם נמחקים בסוף הצפייה.',
      ),
    );
    scroll.appendChild(h('div', { class: 'section-title spaced' }, 'ניגון'));
    scroll.appendChild(
      row('autoplay', 'ניגון אוטומטי של הסרטון הבא', Prefs.autoplayNext ? 'פועל' : 'כבוי', () => {
        Prefs.autoplayNext = !Prefs.autoplayNext;
        render();
      }),
    );
    scroll.appendChild(
      row('history', 'ניקוי היסטוריית צפייה', st.historyCleared ? 'נוקתה' : '', () => {
        Prefs.clearHistory();
        st.historyCleared = true;
        render();
      }),
    );
    scroll.appendChild(h('div', { class: 'section-title spaced' }, 'חשבון ואפליקציה'));
    scroll.appendChild(
      row('reload', 'טעינה מחדש של האפליקציה', '', () => location.reload(), 'עדכונים מגיעים אוטומטית. טעינה מחדש מביאה את הגרסה האחרונה מיד.'),
    );
    scroll.appendChild(
      row('logout', st.confirmLogout ? 'לחץ שוב לאישור ההתנתקות' : 'התנתקות מהחשבון', '', () => {
        if (!st.confirmLogout) {
          st.confirmLogout = true;
          render();
          return;
        }
        Prefs.clearAll();
        Td.logOut();
      }),
    );
    const crash = Crash.last();
    if (crash) {
      const d = new Date(crash.at);
      const when = formatDate(crash.at / 1000) + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
      scroll.appendChild(
        row('crash', 'קריסה אחרונה של ספריית הטלגרם', when, null, 'סה"כ נרשמו ' + Crash.list().length + '. ' + crash.error.split('\n')[0].slice(0, 160)),
      );
    }
    scroll.appendChild(h('div', { class: 'muted version' }, 'גרסה 1.0.' + BUILD));
    setTimeout(() => Nav.restoreFocus());
  }

  async function loadCache() {
    try {
      st.cache = await Td.cacheBytes();
    } catch (e) {
      st.cache = null;
    }
    render();
  }

  screen.onShow = (first) => {
    if (first) {
      render();
      loadCache();
    }
  };
  return screen;
}
