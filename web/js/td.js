// TDLib (tdweb) client: authorization, chat folders, files and small helpers.
import { BUILD } from './build.js';
import { Crash, errorText } from './crash.js';

let credentials = null;

const listeners = new Map();
let client = null;

export class TdError extends Error {
  constructor(code, message) {
    super(message || 'TDLib error');
    this.code = code || 0;
  }
}

export const Td = {
  auth: null,
  setupError: null,
  folders: [],

  needsCredentials: false,

  init(creds) {
    credentials = creds;
    if (!window.tdweb) {
      Td.setupError = 'ספריית הטלגרם לא נטענה. בדוק את החיבור לאינטרנט ונסה שוב.';
      emit('auth', null);
      return;
    }
    if (!credentials) {
      Td.needsCredentials = true;
      emit('auth', null);
      return;
    }
    const TdClient = window.tdweb.default;
    client = new TdClient({
      instanceName: 'teletv',
      isBackground: false,
      jsLogVerbosityLevel: 'error',
      logVerbosityLevel: 1,
      useDatabase: true,
      mode: 'wasm',
      onUpdate,
    });
  },

  /** Sends a request; resolves with the result or rejects with a TdError. */
  async send(query) {
    if (!client) throw new TdError(500, 'TDLib is not running');
    try {
      return await client.send(query);
    } catch (e) {
      if (e instanceof TdError) throw e;
      throw new TdError(e && e.code, (e && (e.message || String(e))) || 'error');
    }
  },

  fire(query) {
    Td.send(query).catch(() => {});
  },

  on(type, fn) {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type).add(fn);
    return () => listeners.get(type).delete(fn);
  },

  requestQr() {
    Td.send({ '@type': 'requestQrCodeAuthentication', other_user_ids: [] }).catch((e) => {
      if (e.code === 400) {
        Td.setupError = 'טלגרם דחה את ההתחברות: ' + e.message + (/API_ID/.test(e.message) ? '. בדוק את api_id ו-api_hash.' : '');
        emit('auth', Td.auth);
      }
    });
  },

  checkPassword(password) {
    return Td.send({ '@type': 'checkAuthenticationPassword', password });
  },

  logOut() {
    Td.fire({ '@type': 'logOut' });
  },

  // ---- Chats ----

  chatCache: new Map(),

  async chat(id) {
    const cached = Td.chatCache.get(id);
    if (cached) return cached;
    const chat = await Td.send({ '@type': 'getChat', chat_id: id });
    Td.chatCache.set(id, chat);
    return chat;
  },

  async chatIds(max, folderId) {
    const list = folderId == null ? { '@type': 'chatListMain' } : { '@type': 'chatListFolder', chat_folder_id: folderId };
    try {
      await Td.send({ '@type': 'loadChats', chat_list: list, limit: max });
    } catch (e) {
      if (e.code !== 404) throw e; // 404 = everything is already loaded
    }
    const chats = await Td.send({ '@type': 'getChats', chat_list: list, limit: max });
    return chats.chat_ids || [];
  },

  async searchChats(query) {
    const local = await Td.send({ '@type': 'searchChats', query, limit: 50 });
    let remote = [];
    try {
      remote = (await Td.send({ '@type': 'searchChatsOnServer', query, limit: 50 })).chat_ids || [];
    } catch (e) {
      remote = [];
    }
    return Array.from(new Set([...(local.chat_ids || []), ...remote]));
  },

  message(chatId, messageId) {
    return Td.send({ '@type': 'getMessage', chat_id: chatId, message_id: messageId });
  },

  // ---- Files ----

  files: new Map(),

  /** Resolves once the file matches the condition (checked now and on every updateFile). */
  waitFile(fileId, condition, timeoutMs = 0) {
    return new Promise((resolve, reject) => {
      let timer = null;
      const off = Td.on('file', (file) => {
        if (file.id === fileId && condition(file)) {
          done();
          resolve(file);
        }
      });
      const done = () => {
        off();
        if (timer) clearTimeout(timer);
      };
      const known = Td.files.get(fileId);
      if (known && condition(known)) {
        done();
        resolve(known);
        return;
      }
      if (timeoutMs > 0) {
        timer = setTimeout(() => {
          done();
          reject(new TdError(408, 'timeout'));
        }, timeoutMs);
      }
    });
  },

  async deleteFile(fileId) {
    try {
      await Td.send({ '@type': 'deleteFile', file_id: fileId });
    } catch (e) {
      // Not downloaded: nothing to delete.
    }
  },

  cancelDownload(fileId) {
    Td.fire({ '@type': 'cancelDownloadFile', file_id: fileId, only_if_pending: false });
  },

  /** Everything this app stores on the TV (database and saved thumbnails), in bytes. */
  async cacheBytes() {
    if (navigator.storage && navigator.storage.estimate) return (await navigator.storage.estimate()).usage || 0;
    return 0;
  },

  /**
   * tdweb has no storage-optimizer: saved files (thumbnails) live in the IndexedDB store named after the
   * instance. Clearing it and reloading frees them; TDLib downloads them again when needed.
   */
  async clearCache() {
    await new Promise((resolve) => {
      const request = indexedDB.open('teletv');
      request.onerror = () => resolve();
      request.onsuccess = () => {
        const db = request.result;
        try {
          const tx = db.transaction(['keyvaluepairs'], 'readwrite');
          tx.objectStore('keyvaluepairs').clear();
          tx.oncomplete = tx.onerror = () => {
            db.close();
            resolve();
          };
        } catch (e) {
          db.close();
          resolve();
        }
      };
    });
    location.reload();
  },
};

function emit(type, value) {
  const set = listeners.get(type);
  if (!set) return;
  for (const fn of Array.from(set)) {
    try {
      fn(value);
    } catch (e) {
      console.error(e);
    }
  }
}

function onUpdate(update) {
  switch (update['@type']) {
    case 'updateAuthorizationState':
      onAuthState(update.authorization_state);
      break;
    case 'updateChatFolders':
      Td.folders = (update.chat_folders || []).map((f) => ({ id: f.id, name: folderName(f) }));
      emit('folders', Td.folders);
      break;
    case 'updateFile':
      Td.files.set(update.file.id, update.file);
      emit('file', update.file);
      break;
    case 'updateChatTitle': {
      const chat = Td.chatCache.get(update.chat_id);
      if (chat) chat.title = update.title;
      break;
    }
    case 'updateFatalError':
      if (Crash.record(update.error)) {
        // TDLib stops for good after a fatal error; a fresh page restarts it from the saved database.
        Td.recovering = true;
        emit('recovering', true);
        setTimeout(() => location.reload(), 1500);
      } else {
        Td.setupError = 'שגיאה פנימית בספריית הטלגרם: ' + errorText(update.error).split('\n')[0];
        emit('auth', Td.auth);
      }
      break;
    default:
      break;
  }
}

function folderName(f) {
  const name = f.name;
  if (name && name.text && typeof name.text.text === 'string') return name.text.text;
  if (typeof f.title === 'string') return f.title;
  return '';
}

function onAuthState(state) {
  Td.auth = state;
  switch (state['@type']) {
    case 'authorizationStateWaitTdlibParameters':
      Td.send({
        '@type': 'setTdlibParameters',
        use_test_dc: false,
        database_encryption_key: '',
        use_file_database: true,
        use_chat_info_database: true,
        use_message_database: true,
        use_secret_chats: false,
        api_id: Number(credentials.apiId),
        api_hash: credentials.apiHash,
        system_language_code: 'he',
        device_model: tvModel(),
        system_version: 'Tizen',
        application_version: '1.0.' + BUILD,
      }).catch((e) => {
        Td.setupError = 'שגיאת אתחול: ' + e.message;
        emit('auth', state);
      });
      break;
    case 'authorizationStateWaitPhoneNumber':
      Td.requestQr();
      break;
    case 'authorizationStateClosed':
      // After logging out TDLib closes for good: start again with a clean page.
      setTimeout(() => location.reload(), 300);
      break;
    default:
      break;
  }
  emit('auth', state);
}

function tvModel() {
  try {
    if (window.webapis && window.webapis.productinfo) return 'Samsung ' + window.webapis.productinfo.getRealModel();
  } catch (e) {
    // Not on a Samsung TV.
  }
  return /Tizen/i.test(navigator.userAgent) ? 'Samsung Smart TV' : 'Web browser';
}
