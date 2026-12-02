# TeleTV for Samsung (Tizen) - context for Claude Code

Samsung Tizen TV version of TeleTV (github.com/LevyG26/teletv, the Android TV app). Same features and look:
watch videos from the owner's Telegram chats with the TV remote. UI is Hebrew, RTL. Target: Samsung 2024 TVs (Tizen 8).

## How it works
- Plain HTML/CSS/JS (ES modules, no build step) in `web/`, published to GitHub Pages by `deploy.yml` on every push.
- The TV runs a tiny launcher package (`tizen/`): it redirects to the Pages URL, so updates need no reinstall.
- Telegram via TDLib compiled to WebAssembly (tdweb). `Build TDLib (web)` (manual, long) builds it with
  `tools/patch-tdweb.js` and publishes release `tdweb-<commit>`; deploy takes the newest one.
- The patch matters: tdweb keeps downloads in memory. It makes downloaded files sparse (256 KB blocks), skips copying
  big files to IndexedDB, and adds `teletvTrim` to free played parts. Without it long movies exhaust TV memory.
- Playback: `player/reader.js` reads file parts while TDLib downloads them (48 MB ahead, frees what is 24 MB behind).
  `player/mse.js` uses mp4box.js to turn the MP4 into fragments for Media Source Extensions. MP4 only (moov at start or
  end); MKV/TS/AVI show a "not supported" message.
- Credentials: api_id/api_hash are never in the repo or the published site. `tools/install-tv.ps1` asks for them and
  writes `tizen/config.local.js` (gitignored) into the TV package, which passes them in the URL fragment. In a desktop
  browser the app asks for them once (setup screen) and keeps them in localStorage.
- tdweb has no getStorageStatistics/optimizeStorage. Thumbnails are cleared by emptying the `teletv` IndexedDB store.

## Layout
- `web/js/td.js` TDLib client, `models.js`, `prefs.js` (localStorage), `pagers.js` (chat/global video paging),
  `nav.js` (screen stack, remote keys, spatial focus), `ui.js` (components), `screens/*`, `player/*`.
- Units: 1rem = 1/960 of the screen width, same numbers as dp in the Android app. Palette in `web/css/app.css`. No yellow.

## Conventions
- Commit straight to main. Keep it dependency-free in `web/` (libraries come from npm at deploy time).
- Test UI changes in a desktop browser before pushing; the TV can only be tested by the owner.
