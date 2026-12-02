// Launcher installed on the TV. The app itself is published on GitHub Pages, so it updates
// without reinstalling. The Telegram credentials stay in this package and are handed to the app
// in the URL fragment, which is never sent to a server.
var APP_URL = 'https://levyg26.github.io/teletv-tizen/';

function registerKeys() {
  try {
    ['MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop', 'MediaFastForward', 'MediaRewind',
     'MediaTrackNext', 'MediaTrackPrevious', 'ChannelUp', 'ChannelDown'].forEach(function (k) {
      try { tizen.tvinputdevice.registerKey(k); } catch (e) {}
    });
  } catch (e) {}
}

function start() {
  if (!navigator.onLine) {
    document.getElementById('msg').textContent = 'אין חיבור לאינטרנט. מנסה שוב…';
    setTimeout(start, 3000);
    return;
  }
  var cfg = window.TELETV_CREDENTIALS || null;
  var hash = cfg ? '#cfg=' + encodeURIComponent(btoa(JSON.stringify(cfg))) : '';
  location.replace(APP_URL + '?t=' + Date.now() + hash);
}

document.addEventListener('keydown', function (e) {
  if (e.keyCode === 10009) { try { tizen.application.getCurrentApplication().exit(); } catch (x) {} }
});
registerKeys();
start();
