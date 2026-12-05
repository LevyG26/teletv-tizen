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
  `player/mse.js` repackages the file into fMP4 fragments for Media Source Extensions: MP4 via mp4box.js (moov at
  start or end), MKV via `player/mkv.js` (demuxer: tracks, clusters, lacing, header stripping, Cues or bitrate
  estimate for seeking) and `player/fmp4.js` (writer). MKV video: H.264, H.265. MKV audio: AAC, MP3, AC-3, E-AC-3,
  Opus (whatever the TV decodes; otherwise plays without sound and says so). All SourceBuffers must be added before
  the first append, so MkvSource picks tracks (reading the first clusters for AC-3 settings) before pushing data.
  Matroska has presentation times only: decode times are the sorted presentation times, and presentation is delayed
  by a fixed D (>= reorder depth) for video and audio alike. TS/AVI show "not supported".
- Series: `episodes.js` parses series/season/episode from captions and file names (S01E02, 1x02, Season/Episode,
  עונה X פרק Y, ע2 פ5, פרק N); "פרק N" alone means the chat is the series. Chat screen offers "תצוגת סדרות"
  (`screens/series.js`, loads up to 1500 videos, seasons as chips). The player reorders any queue into episode order
  (`seriesOrder`). Near the end of the last known episode, `next-episode.js` searches all chats for the next one and
  only offers it (never autoplays a cross-chat match).
- Subtitles: text tracks inside MKV (S_TEXT/UTF8, ASS/SSA, WebVTT) are collected per cluster (BlockDuration gives
  the end) and drawn by the player over the video; Hebrew is picked automatically, else forced/default, unless the
  user turned subtitles off (Prefs.subtitlesOn). Picture subtitles (PGS/VobSub) and MP4 subtitles are not shown.
- TV install: Tizen Studio is retired; use the Tizen extension for VS Code (Baseline SDK in
  %USERPROFILE%.tizen-extension-platform, CLI `tz pack` / `tz install`). See `tools/install-tv.ps1`. On a Hebrew TV menu
  the Developer Mode Host PC IP fields fill right to left: type the address reversed. The TV reports what it saved at
  http://<tv>:8001/api/v2/ (developerIP). Owner TV: UE55CU8000 (2023), Tizen 9.0, armv7.
- Credentials: api_id/api_hash are never in the repo or the published site. `tools/install-tv.ps1` asks for them and
  writes `tizen/config.local.js` (gitignored) into the TV package, which passes them in the URL fragment. In a desktop
  browser the app asks for them once (setup screen) and keeps them in localStorage.
- TDLib crashes on the owner's TV (~30 min into use: "memory access out of bounds", or a binlog CRC check failing
  on two equal values) are faults in the TV's WebAssembly engine, not bad data: a reload works. `crash.js` records
  each crash (localStorage `teletv.crashes`, shown in Settings) and reloads; 3 crashes in 5 minutes show the error
  screen instead. Deploy runs `tools/patch-tdweb-memory.js`, which grows TDLib's memory to 128 MB at startup so it
  never grows during use (suspected trigger; check the crash log to see whether it helped).
- tdweb has no getStorageStatistics/optimizeStorage. Thumbnails are cleared by emptying the `teletv` IndexedDB store.

## Layout
- `web/js/td.js` TDLib client, `models.js`, `prefs.js` (localStorage), `pagers.js` (chat/global video paging),
  `nav.js` (screen stack, remote keys, spatial focus), `ui.js` (components), `screens/*`, `player/*`.
- Units: 1rem = 1/960 of the screen width, same numbers as dp in the Android app. Palette in `web/css/app.css`. No yellow.

## Conventions
- Commit straight to main. Keep it dependency-free in `web/` (libraries come from npm at deploy time).
- Test UI changes in a desktop browser before pushing; the TV can only be tested by the owner.
