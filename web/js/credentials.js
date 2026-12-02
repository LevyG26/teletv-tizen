// Telegram api_id / api_hash. They are never part of the published site: the package installed on the
// TV passes them in the URL fragment (#cfg=..., not sent to any server), or they are typed once in the
// setup screen. Either way they are kept only in this device's storage.
const KEY = 'teletv.credentials';

export function loadCredentials() {
  const match = location.hash.match(/cfg=([^&]+)/);
  if (match) {
    try {
      const c = JSON.parse(atob(decodeURIComponent(match[1])));
      if (c && c.apiId && c.apiHash) saveCredentials(Number(c.apiId), String(c.apiHash));
    } catch (e) {
      // Malformed: ignore.
    }
    history.replaceState(null, '', location.pathname + location.search);
  }
  try {
    const c = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (c && c.apiId && c.apiHash) return c;
  } catch (e) {
    // ignore
  }
  return null;
}

export function saveCredentials(apiId, apiHash) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ apiId, apiHash }));
  } catch (e) {
    // ignore
  }
}
