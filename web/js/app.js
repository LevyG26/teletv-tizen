// Entry point: starts TDLib and switches between login and the main screens.
import { Td } from './td.js';
import { loadCredentials } from './credentials.js';
import { Nav } from './nav.js';
import { h, spinner } from './ui.js';
import { startupScreen } from './screens/login.js';
import { homeScreen } from './screens/home.js';

const STORAGE_LIMIT = 400 * 1024 * 1024;

function main() {
  Nav.init(document.getElementById('app'));
  let mode = null;
  let startup = null;

  const route = () => {
    const ready = !Td.needsCredentials && Td.auth && Td.auth['@type'] === 'authorizationStateReady' && !Td.setupError;
    if (ready && mode !== 'main') {
      mode = 'main';
      startup = null;
      Nav.replaceAll(homeScreen());
    } else if (!ready && mode !== 'startup') {
      mode = 'startup';
      startup = startupScreen();
      Nav.replaceAll(startup);
    } else if (!ready && startup) {
      startup.render();
    }
  };

  Td.on('auth', route);
  Td.on('recovering', () => {
    document.body.appendChild(h('div', { class: 'recovering' }, spinner(20),'מתחבר מחדש לטלגרם…'));
  });
  route();
  Td.init(loadCredentials());
  trimStorage();
}

/** Thumbnails pile up in browser storage; start fresh when they take too much of the TV. */
async function trimStorage() {
  try {
    const usage = await Td.cacheBytes();
    // Once per session at most, so a large database can't cause a reload loop.
    if (usage > STORAGE_LIMIT && !sessionStorage.getItem('teletv.trimmed')) {
      sessionStorage.setItem('teletv.trimmed', '1');
      await Td.clearCache();
    }
  } catch (e) {
    // ignore
  }
}

main();
