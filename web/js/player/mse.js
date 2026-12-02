// Plays an MP4 from Telegram through Media Source Extensions.
//
// The TV's <video> element can't read from TDLib directly, so mp4box.js parses the file as it downloads
// and repackages it into fragments (fMP4) that the TV's decoder accepts. Only a window around the play
// position is kept: the reader frees played parts and old fragments are removed from the decoder buffer.

const CHUNK = 1024 * 1024;
const AHEAD_SECONDS = 45;
const KEEP_BEHIND_SECONDS = 20;
const MAX_QUEUED_BYTES = 24 * 1024 * 1024;
const FAR_AHEAD_SECONDS = 90;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class UnsupportedError extends Error {}

export class MsePlayer {
  /**
   * @param video  the <video> element
   * @param reader a TdFileReader
   * @param startSeconds where to start
   * @param onFatal called with an Error when playback can't continue
   * @param durationHint the duration Telegram reports, used when the file itself has none
   */
  constructor(video, reader, startSeconds, onFatal, durationHint) {
    this.durationHint = durationHint || 0;
    this.video = video;
    this.reader = reader;
    this.startSeconds = startSeconds || 0;
    this.onFatal = onFatal;
    this.closed = false;
    this.ready = false;
    this.gen = 0;
    this.nextPos = 0;
    this.pendingNext = null;
    this.tracks = [];
    this.eof = false;
    this.notes = [];
  }

  async start() {
    if (!window.MediaSource || !window.MP4Box) throw new UnsupportedError('הדפדפן לא תומך בניגון הזרמה');
    const head = new Uint8Array(await this.reader.read(0, Math.min(64 * 1024, this.reader.size)));
    if (!isMp4(head)) throw new UnsupportedError(formatName(head));

    this.ms = new MediaSource();
    this.objectUrl = URL.createObjectURL(this.ms);
    this.video.src = this.objectUrl;
    await new Promise((resolve) => this.ms.addEventListener('sourceopen', resolve, { once: true }));

    const mp4 = window.MP4Box.createFile();
    this.mp4 = mp4;
    mp4.onError = (e) => this.fail(new Error('קובץ הווידאו פגום: ' + e));
    mp4.onReady = (info) => this.onReady(info);
    mp4.onSegment = (id, rec, buffer, sampleNum) => {
      rec.queue.push(buffer);
      rec.queuedBytes += buffer.byteLength;
      mp4.releaseUsedSamples(id, sampleNum);
      this.pump(rec);
    };
    this.feed();
  }

  onReady(info) {
    const video = info.videoTracks && info.videoTracks[0];
    const audio = info.audioTracks && info.audioTracks[0];
    if (!video) {
      this.fail(new UnsupportedError('לא נמצא ערוץ וידאו בקובץ'));
      return;
    }
    let duration = info.duration && info.timescale ? info.duration / info.timescale : 0;
    if (!(duration > 0) && video.duration && video.timescale) duration = video.duration / video.timescale;
    if (!(duration > 0)) duration = this.durationHint;
    if (duration > 0 && isFinite(duration)) {
      try {
        this.ms.duration = duration;
      } catch (e) {
        // ignore
      }
    }
    const add = (track, kind) => {
      const mime = kind + '/mp4; codecs="' + track.codec + '"';
      if (!window.MediaSource.isTypeSupported(mime)) return null;
      const sb = this.ms.addSourceBuffer(mime);
      const rec = { id: track.id, sb, queue: [], queuedBytes: 0, kind };
      sb.addEventListener('updateend', () => {
        this.pump(rec);
        this.evict(rec);
        this.maybeEnd();
      });
      sb.addEventListener('error', () => this.fail(new Error('שגיאת פענוח של ' + (kind === 'video' ? 'הווידאו' : 'השמע'))));
      this.mp4.setSegmentOptions(track.id, rec, { nbSamples: kind === 'video' ? 90 : 150 });
      this.tracks.push(rec);
      return rec;
    };
    if (!add(video, 'video')) {
      this.fail(new UnsupportedError('הקידוד של הסרטון (' + video.codec + ') לא נתמך בטלוויזיה'));
      return;
    }
    if (audio && !add(audio, 'audio')) this.notes.push('השמע בקידוד ' + audio.codec + ' לא נתמך, הסרטון יתנגן בלי קול');
    for (const seg of this.mp4.initializeSegmentation()) {
      seg.user.queue.push(seg.buffer);
      seg.user.queuedBytes += seg.buffer.byteLength;
      this.pump(seg.user);
    }
    this.mp4.start();
    this.ready = true;
    const s = this.mp4.seek(this.startSeconds, true);
    this.pendingNext = s.offset;
    if (this.startSeconds > 0) this.video.currentTime = this.startSeconds;
  }

  /** Reads the file in order and hands it to mp4box, staying a bounded distance ahead of playback. */
  async feed() {
    while (!this.closed) {
      try {
        if (this.ready && (this.bufferedAhead() > AHEAD_SECONDS || this.queuedBytes() > MAX_QUEUED_BYTES)) {
          await sleep(300);
          continue;
        }
        if (this.nextPos >= this.reader.size) {
          if (!this.ready) {
            this.fail(new UnsupportedError('הקובץ פגום: לא נמצא בו מידע על הסרטון'));
            return;
          }
          if (!this.eof) {
            this.eof = true;
            if (this.mp4) this.mp4.flush();
            this.maybeEnd();
          }
          await sleep(300);
          continue;
        }
        const at = this.nextPos;
        const gen = this.gen;
        const buffer = await this.reader.read(at, CHUNK);
        if (this.closed) return;
        if (gen !== this.gen) continue; // a seek happened while reading
        buffer.fileStart = at;
        const next = this.mp4.appendBuffer(buffer);
        if (this.pendingNext != null) {
          this.nextPos = this.pendingNext;
          this.pendingNext = null;
        } else {
          this.nextPos = typeof next === 'number' && next !== at ? next : at + buffer.byteLength;
        }
      } catch (e) {
        if (this.closed || e.code === 499) return;
        this.fail(e);
        return;
      }
    }
  }

  /** Jumps to a time: mp4box restarts at the key frame before it, and the reader follows. */
  seek(seconds) {
    if (!this.ready) {
      this.startSeconds = seconds;
      return;
    }
    this.gen++;
    for (const rec of this.tracks) {
      rec.queue = [];
      rec.queuedBytes = 0;
      if (!rec.sb.updating && this.ms.readyState === 'open') {
        try {
          rec.sb.abort();
        } catch (e) {
          // ignore
        }
      }
    }
    const s = this.mp4.seek(seconds, true);
    this.nextPos = s.offset;
    this.pendingNext = null;
    this.eof = false;
    this.video.currentTime = seconds;
  }

  pump(rec) {
    if (this.closed || rec.sb.updating || !rec.queue.length || this.ms.readyState === 'closed') return;
    const buffer = rec.queue[0];
    try {
      rec.sb.appendBuffer(buffer);
      rec.queue.shift();
      rec.queuedBytes -= buffer.byteLength;
    } catch (e) {
      if (e.name === 'QuotaExceededError') {
        // The decoder buffer is full: drop more of what was already played and try again shortly.
        this.evict(rec, 5);
        setTimeout(() => this.pump(rec), 500);
      } else {
        this.fail(e);
      }
    }
  }

  evict(rec, keepBehind = KEEP_BEHIND_SECONDS) {
    if (rec.sb.updating || this.ms.readyState !== 'open') return;
    const t = this.video.currentTime;
    const b = rec.sb.buffered;
    if (!b.length) return;
    const start = b.start(0);
    const end = b.end(b.length - 1);
    try {
      if (start < t - keepBehind - 10) rec.sb.remove(0, t - keepBehind);
      // After seeking back, what was buffered far ahead is not needed soon: free it too.
      else if (end > t + FAR_AHEAD_SECONDS + 30) rec.sb.remove(t + FAR_AHEAD_SECONDS, end + 1);
    } catch (e) {
      // ignore
    }
  }

  maybeEnd() {
    if (!this.eof || this.closed || this.ms.readyState !== 'open') return;
    if (this.tracks.some((r) => r.sb.updating || r.queue.length)) return;
    try {
      this.ms.endOfStream();
    } catch (e) {
      // ignore
    }
  }

  bufferedAhead() {
    const b = this.video.buffered;
    const t = this.video.currentTime;
    for (let i = 0; i < b.length; i++) if (b.start(i) <= t + 0.5 && b.end(i) >= t) return b.end(i) - t;
    return 0;
  }

  bufferedEnd() {
    return this.video.currentTime + this.bufferedAhead();
  }

  queuedBytes() {
    return this.tracks.reduce((n, r) => n + r.queuedBytes, 0);
  }

  fail(e) {
    if (this.closed) return;
    this.closed = true;
    this.reader.close();
    if (this.onFatal) this.onFatal(e);
  }

  destroy() {
    this.closed = true;
    this.reader.close();
    try {
      if (this.mp4) this.mp4.stop();
    } catch (e) {
      // ignore
    }
    this.mp4 = null;
    this.video.removeAttribute('src');
    try {
      this.video.load();
    } catch (e) {
      // ignore
    }
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
  }
}

function isMp4(head) {
  if (head.length < 12) return false;
  const type = String.fromCharCode(head[4], head[5], head[6], head[7]);
  return type === 'ftyp' || type === 'moov' || type === 'mdat' || type === 'free' || type === 'wide' || type === 'skip';
}

function formatName(head) {
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return 'קבצי MKV/WebM עדיין לא נתמכים בטלוויזיה';
  if (head[0] === 0x47) return 'קבצי TS עדיין לא נתמכים בטלוויזיה';
  if (head[0] === 0x52 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x46) return 'קבצי AVI לא נתמכים בטלוויזיה';
  return 'פורמט הקובץ לא נתמך בטלוויזיה';
}
