// Recognizes TV episodes in captions and file names: series name, season and episode number.
// Used to sort a chat's episodes by number, play the right next episode, and find it in other chats.

const NOISE = [
  /\b(2160|1080|720|576|480|360)[pi]\b/gi,
  /\b(4k|uhd|hd|fhd|sd|hdr|hdr10|dv|web[ .-]?dl|webrip|web|bluray|blu[ .-]?ray|brrip|bdrip|dvdrip|hdtv|x26[45]|h\.?26[45]|hevc|avc|aac\d?(\.\d)?|ac3|eac3|ddp?\d?(\.\d)?|atmos|10bit|8bit|nf|amzn|dsnp|hmax|atvp|proper|repack|multi|dual|subs?|heb(sub)?|eng)\b/gi,
  /\b(19|20)\d{2}\b/g,
  /מתורגמ(ים|ת|ות)?|תרגום|כתוביות|לצפייה ישירה|צפייה ישירה|באיכות גבוהה|איכות|חדש|בלעדי|מלא|מדובב(ת)?/g,
];

/** Lowercase, no punctuation, single spaces: the key that groups one series. */
export function seriesKey(name) {
  return (name || '')
    .toLowerCase()
    .replace(/[֑-ׇ]/g, '') // Hebrew vowel marks
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function cleanName(raw) {
  let s = (raw || '')
    .replace(/\.[a-z0-9]{2,4}$/i, '') // file extension
    .replace(/[_.]+/g, ' ')
    .replace(/\[[^\]]*\]|\([^)]*\)|\{[^}]*\}/g, ' ')
    .replace(/[\p{Extended_Pictographic}️‍]/gu, ' ');
  for (const re of NOISE) s = s.replace(re, ' ');
  s = s
    .replace(/[|•·:\-–—#@]+\s*$/g, '')
    .replace(/^\s*[|•·:\-–—#@]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  // Words like "season"/"עונה" left dangling at the end.
  s = s.replace(/\s*(season|עונה|ע'|ע)\s*$/i, '').trim();
  return s;
}

const PATTERNS = [
  // S01E02, s1e2, S01 E02, S01.E02, S01-E02, S01E02-E03
  { re: /\bs(\d{1,2})\s*[.\-_ ]?\s*e(\d{1,3})\b/i, season: 1, episode: 2 },
  // 1x02 (not 1920x1080)
  { re: /(?:^|[^\d])(\d{1,2})x(\d{2,3})(?!\d)/i, season: 1, episode: 2 },
  // Season 2 Episode 5 / Season 2 Ep 5
  { re: /\bseason\s*(\d{1,2})\s*[,.\-]?\s*(?:episode|ep)\.?\s*(\d{1,3})\b/i, season: 1, episode: 2 },
  // עונה 2 פרק 5, ע2 פ5, ע.2 פ.5, ע' 2 פ' 5
  { re: /(?:עונה|ע['׳.]?)\s*(\d{1,2})\s*[,.\-–]?\s*(?:פרק|פ['׳.]?)\s*(\d{1,3})/, season: 1, episode: 2 },
  // פרק 5 עונה 2
  { re: /(?:פרק|פ['׳.]?)\s*(\d{1,3})\s*[,.\-–]?\s*(?:עונה|ע['׳.]?)\s*(\d{1,2})/, season: 2, episode: 1 },
  // Episode 12, Ep 12, EP12, E12 (season unknown)
  { re: /\b(?:episode|ep)\.?\s*(\d{1,3})\b/i, season: 0, episode: 1 },
  { re: /(?:^|[\s\-_.[(])e(\d{2,3})(?:[\s\-_.\])]|$)/i, season: 0, episode: 1 },
  // פרק 12 (season unknown)
  { re: /פרק\s*(\d{1,3})/, season: 0, episode: 1 },
];

/**
 * Finds an episode in a text (caption line or file name).
 * Returns { name, key, season, episode } or null. Season is 1 when the text doesn't say.
 * name/key are empty when the text has only the number ("פרק 5"); the chat then stands for the series.
 */
export function parseEpisode(text) {
  if (!text) return null;
  const t = String(text);
  for (const p of PATTERNS) {
    const m = t.match(p.re);
    if (!m) continue;
    const episode = parseInt(m[p.episode], 10);
    const season = p.season ? parseInt(m[p.season], 10) : 1;
    if (!(episode > 0) || episode > 500 || !(season > 0) || season > 60) continue;
    const before = t.slice(0, m.index);
    let name = cleanName(before);
    // "Episode 5 - Series Name": when nothing precedes the number, the name may follow it.
    if (!name) {
      const after = cleanName(t.slice(m.index + m[0].length).replace(/^\s*[-–:|]\s*/, ''));
      if (after && after.split(' ').length <= 6) name = after;
    }
    return { name, key: seriesKey(name), season, episode };
  }
  return null;
}

/** Episode info of a video: from its caption and its file name, whichever recognizes more. */
export function videoEpisode(video) {
  const fromTitle = parseEpisode(video.title);
  const fromFile = video.fileName ? parseEpisode(video.fileName) : null;
  if (fromTitle && fromTitle.key) return fromTitle;
  if (fromFile && fromFile.key) return fromFile;
  return fromTitle || fromFile;
}

/**
 * Groups episodes of a list of videos: [{ key, name, seasons: Map(season -> [video sorted by episode]) }],
 * largest series first. Videos without an episode number are left out. A video's episode info is in video.ep.
 */
export function groupSeries(videos) {
  const map = new Map();
  for (const v of videos) {
    const ep = v.ep !== undefined ? v.ep : (v.ep = videoEpisode(v));
    if (!ep) continue;
    let s = map.get(ep.key);
    if (!s) {
      s = { key: ep.key, name: ep.name, count: 0, seasons: new Map() };
      map.set(ep.key, s);
    }
    if (!s.name && ep.name) s.name = ep.name;
    s.count++;
    if (!s.seasons.has(ep.season)) s.seasons.set(ep.season, []);
    s.seasons.get(ep.season).push(v);
  }
  for (const s of map.values()) {
    for (const list of s.seasons.values()) list.sort((a, b) => a.ep.episode - b.ep.episode || a.date - b.date);
    s.seasons = new Map([...s.seasons.entries()].sort((a, b) => a[0] - b[0]));
  }
  return [...map.values()].sort((a, b) => b.count - a.count);
}

/** The episodes of the series a video belongs to, in watching order (season, then episode). */
export function seriesOrder(videos, video) {
  const ep = video.ep !== undefined ? video.ep : (video.ep = videoEpisode(video));
  if (!ep) return null;
  const same = videos.filter((v) => {
    const e = v.ep !== undefined ? v.ep : (v.ep = videoEpisode(v));
    return e && e.key === ep.key;
  });
  if (same.length < 2) return null;
  // One copy per episode number (several qualities of the same episode): keep the one picked, else the newest.
  const byNumber = new Map();
  for (const v of same) {
    const k = v.ep.season * 1000 + v.ep.episode;
    const cur = byNumber.get(k);
    if (!cur || v === video || (cur !== video && v.date > cur.date)) byNumber.set(k, v);
  }
  return [...byNumber.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1]);
}

export function episodeLabel(ep) {
  if (!ep) return '';
  return (ep.season > 1 ? 'עונה ' + ep.season + ' ' : '') + 'פרק ' + ep.episode;
}
