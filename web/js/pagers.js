// Paging through videos: one chat (VideoPager) or all chats (GlobalVideoSearch).
// Both merge real video messages with video files sent as documents, newest first.
import { Td } from './td.js';
import { toVideo } from './models.js';

const FILTERS = [{ '@type': 'searchMessagesFilterVideo' }, { '@type': 'searchMessagesFilterDocument' }];

class Merger {
  constructor(sources, order, maxFetches) {
    this.sources = sources;
    this.order = order;
    this.maxFetches = maxFetches;
    this.busy = null;
  }

  get hasMore() {
    return this.sources.some((s) => !s.done || s.buffer.length > 0);
  }

  nextPage(pageSize = 40) {
    // One page at a time, in order.
    const run = async () => {
      const out = [];
      const fetches = this.sources.map(() => 0);
      while (out.length < pageSize) {
        for (let i = 0; i < this.sources.length; i++) {
          const s = this.sources[i];
          while (s.buffer.length === 0 && !s.done && fetches[i] < this.maxFetches) {
            await s.fetch();
            fetches[i]++;
          }
        }
        const ready = this.sources.filter((s) => s.buffer.length > 0);
        if (!ready.length) break;
        // A source that is still searching could hold newer items: return what we have so far.
        if (out.length && this.sources.some((s) => s.buffer.length === 0 && !s.done)) break;
        let best = ready[0];
        for (const s of ready) if (this.order(s.buffer[0]) > this.order(best.buffer[0])) best = s;
        out.push(best.buffer.shift());
      }
      return out;
    };
    const p = (this.busy || Promise.resolve()).then(run, run);
    this.busy = p.catch(() => {});
    return p;
  }
}

export class VideoPager extends Merger {
  constructor(chatId, query, isProtected) {
    const sources = FILTERS.map((filter) => ({
      fromId: 0,
      done: false,
      buffer: [],
      async fetch() {
        const found = await Td.send({
          '@type': 'searchChatMessages',
          chat_id: chatId,
          query,
          from_message_id: this.fromId,
          offset: 0,
          limit: 50,
          filter,
        });
        for (const m of found.messages || []) {
          const v = toVideo(m, isProtected);
          if (v) this.buffer.push(v);
        }
        this.fromId = found.next_from_message_id || 0;
        if (!this.fromId || !(found.messages || []).length) this.done = true;
      },
    }));
    super(sources, (v) => v.messageId, 6);
  }
}

export const SEARCH_SCOPES = [
  { id: 'all', label: 'הכול', filter: null, kind: null },
  { id: 'channels', label: 'ערוצים', filter: { '@type': 'searchMessagesChatTypeFilterChannel' }, kind: 'ערוץ' },
  { id: 'groups', label: 'קבוצות', filter: { '@type': 'searchMessagesChatTypeFilterGroup' }, kind: 'קבוצה' },
  { id: 'private', label: 'פרטי', filter: { '@type': 'searchMessagesChatTypeFilterPrivate' }, kind: "צ'אט פרטי" },
];

export class GlobalVideoSearch extends Merger {
  constructor(query, scope) {
    const titles = new Map();
    const sources = FILTERS.map((filter) => ({
      offset: '',
      done: false,
      buffer: [],
      async fetch() {
        const q = {
          '@type': 'searchMessages',
          query,
          offset: this.offset,
          limit: 50,
          filter,
          min_date: 0,
          max_date: 0,
        };
        if (scope.filter) q.chat_type_filter = scope.filter;
        const found = await Td.send(q);
        for (const m of found.messages || []) {
          let chat;
          try {
            chat = await Td.chat(m.chat_id);
          } catch (e) {
            continue;
          }
          titles.set(m.chat_id, chat.title);
          const v = toVideo(m, !!chat.has_protected_content);
          if (v) this.buffer.push(v);
        }
        this.offset = found.next_offset || '';
        if (!this.offset || !(found.messages || []).length) this.done = true;
      },
    }));
    super(sources, (v) => v.date, 4);
    this.titles = titles;
  }

  chatTitle(id) {
    return this.titles.get(id) || null;
  }
}
