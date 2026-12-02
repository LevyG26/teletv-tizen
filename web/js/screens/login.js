// Startup and login: connecting, QR code login, two-step password.
import { Td } from '../td.js';
import { h, clear, button, centerMessage, loadingMessage, textInput } from '../ui.js';
import { Nav } from '../nav.js';
import { saveCredentials } from '../credentials.js';

export function startupScreen() {
  const el = h('div', { class: 'screen' });
  const screen = { el };
  let lastLink = null;
  let lastType; // undefined, so the first render always draws

  function render() {
    const auth = Td.auth;
    const type = auth ? auth['@type'] : null;
    if (Td.needsCredentials) {
      if (lastType === 'credentials') return;
      lastType = 'credentials';
      clear(el);
      el.appendChild(credentialsView());
      setTimeout(() => Nav.restoreFocus());
      return;
    }
    if (Td.setupError) {
      clear(el);
      el.appendChild(centerMessage('לא ניתן להפעיל את האפליקציה', Td.setupError, button('נסה שוב', () => location.reload())));
      Nav.restoreFocus();
      return;
    }
    if (type === 'authorizationStateWaitOtherDeviceConfirmation') {
      if (lastType === type && lastLink === auth.link) return;
      lastLink = auth.link;
      lastType = type;
      clear(el);
      el.appendChild(qrView(auth.link));
      return;
    }
    if (type === lastType) return;
    lastType = type;
    clear(el);
    switch (type) {
      case 'authorizationStateWaitPassword':
        el.appendChild(passwordView(auth.password_hint));
        break;
      case 'authorizationStateLoggingOut':
      case 'authorizationStateClosing':
      case 'authorizationStateClosed':
        el.appendChild(loadingMessage('מתנתק…'));
        break;
      case null:
      case 'authorizationStateWaitTdlibParameters':
      case 'authorizationStateWaitPhoneNumber':
        el.appendChild(loadingMessage('מתחבר לטלגרם…'));
        break;
      default:
        el.appendChild(
          centerMessage(
            'ההתחברות כאן נעשית רק בקוד QR',
            'החשבון ביקש שלב התחברות אחר. חזור למסך קוד ה-QR ונסה שוב.',
            button('חזרה לקוד QR', () => Td.requestQr()),
          ),
        );
    }
    setTimeout(() => Nav.restoreFocus());
  }

  screen.render = render;
  render();
  return screen;
}

function qrView(link) {
  const box = h('div', { class: 'qr-box' });
  try {
    const qr = window.qrcode(0, 'M');
    qr.addData(link);
    qr.make();
    box.innerHTML = qr.createSvgTag({ cellSize: 8, margin: 0, scalable: true });
  } catch (e) {
    box.textContent = link;
  }
  const step = (n, text) => h('div', { class: 'step' }, h('div', { class: 'step-num' }, String(n)), h('div', { class: 'step-text' }, text));
  return h(
    'div',
    { class: 'login' },
    h(
      'div',
      { class: 'login-text' },
      h('div', { class: 'display' }, 'התחברות לחשבון'),
      step(1, 'פתח את טלגרם בטלפון'),
      step(2, 'הגדרות > מכשירים > קישור מכשיר'),
      step(3, 'סרוק את הקוד שעל המסך'),
      h('div', { class: 'muted login-note' }, 'הקוד מתחדש אוטומטית כל כמה שניות.'),
    ),
    box,
  );
}

function passwordView(hint) {
  const error = h('div', { class: 'error' });
  let busy = false;
  const submit = async (value) => {
    if (busy || !value) return;
    busy = true;
    error.textContent = 'בודק…';
    try {
      await Td.checkPassword(value);
      error.textContent = '';
    } catch (e) {
      error.textContent = /PASSWORD_HASH_INVALID/.test(e.message) ? 'הסיסמה שגויה' : 'שגיאה: ' + e.message;
    } finally {
      busy = false;
    }
  };
  const input = textInput('סיסמה', '', submit, { password: true, key: 'password' });
  return h(
    'div',
    { class: 'center-message' },
    h('div', { class: 'display' }, 'אימות דו-שלבי'),
    h('div', { class: 'muted' }, 'הזן את סיסמת האימות הדו-שלבי של החשבון'),
    hint ? h('div', { class: 'muted' }, 'רמז: ' + hint) : null,
    h('div', { class: 'row gap' }, input, button('אישור', () => submit(input.input.value.trim()))),
    error,
  );
}

/** First run outside the TV package: the Telegram app credentials, typed once and kept on this device. */
function credentialsView() {
  const error = h('div', { class: 'error' });
  const id = textInput('api_id', '', () => Nav.focus(hash), { key: 'cred:id' });
  const hash = textInput('api_hash', '', () => save(), { key: 'cred:hash' });
  const save = () => {
    const apiId = Number(id.input.value.trim());
    const apiHash = hash.input.value.trim();
    if (!apiId || !/^[0-9a-f]{32}$/i.test(apiHash)) {
      error.textContent = 'api_id הוא מספר, ו-api_hash הוא 32 תווים (0-9, a-f)';
      return;
    }
    saveCredentials(apiId, apiHash);
    location.reload();
  };
  return h(
    'div',
    { class: 'center-message' },
    h('div', { class: 'display' }, 'הגדרה ראשונה'),
    h('div', { class: 'center-detail' }, 'הזן את api_id ו-api_hash של האפליקציה מ-my.telegram.org. הם נשמרים רק במכשיר הזה. בטלוויזיה הם מגיעים מחבילת ההתקנה.'),
    h('div', { class: 'row gap' }, id, hash),
    button('שמירה', save, { key: 'cred:save' }),
    error,
  );
}
