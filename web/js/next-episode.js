// Finds the next episode of a series anywhere in the user's chats (Telegram's global search).
// The result is only offered to the user: names can match a different show, so it never plays by itself.
import { Td } from './td.js';
import { toVideo } from './models.js';
import { videoEpisode } from './episodes.js';

const FILTERS = [{ '@type': 'searchMessagesFilterVideo' }, { '@type': 'searchMessagesFilterDocument' }];

/** Returns { video, chatTitle, sameChat } for the episode after `video`, or null. */
export async function findNextEpisode(video) {
  const ep = video.ep !== undefined ? video.ep : (video.ep = videoEpisode(video));
  if (!ep || !ep.name) return null;
  const targets = [
    [ep.season, ep.episode + 1],
    [ep.season + 1, 1],
  ];
  const found = [];
  for (const filter of FILTERS) {
    try {
      const res = await Td.send({ '@type': 'searchMessages', query: ep.name, offset: '', limit: 100, filter, min_date: 0, max_date: 0 });
      for (const m of res.messages || []) {
        const v = toVideo(m, false);
        if (!v || (v.chatId === video.chatId && v.messageId === video.messageId)) continue;
        v.ep = videoEpisode(v);
        if (v.ep && v.ep.key === ep.key) found.push(v);
      }
    } catch (e) {
      // Search failed: no suggestion.
    }
  }
  for (const [season, episode] of targets) {
    const matches = found.filter((v) => v.ep.season === season && v.ep.episode === episode);
    if (!matches.length) continue;
    // Same chat first, then the newest upload.
    matches.sort((a, b) => (b.chatId === video.chatId) - (a.chatId === video.chatId) || b.date - a.date);
    const v = matches[0];
    let chatTitle = '';
    try {
      const chat = await Td.chat(v.chatId);
      chatTitle = chat.title || '';
      v.isProtected = !!chat.has_protected_content;
    } catch (e) {
      // Title unknown.
    }
    return { video: v, chatTitle, sameChat: v.chatId === video.chatId };
  }
  return null;
}
