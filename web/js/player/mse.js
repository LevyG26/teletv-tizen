// Plays a Telegram video file through Media Source Extensions.
//
// The TV's <video> element can't read from TDLib directly, so the file is parsed as it downloads and
// repackaged into fragments (fMP4) that the TV's decoder accepts:
//  - MP4: mp4box.js does the parsing and fragmenting (Mp4Source).
//  - MKV: our Matroska demuxer plus fMP4 writer (MkvSource).
// Only a window around the play position is kept: the reader frees played parts of the download, and
// fragments far behind (or far ahead, after seeking back) are removed from the decoder buffer.
import { MkvDemuxer, isMkv, subtitleTracks, subtitleText } from './mkv.js';
import { initSegment, mediaSegment } from './fmp4.js';

const CHUNK = 1024 * 1024;
const AHEAD_SECONDS = 45;
const KEEP_BEHIND_SECONDS = 20;
const FAR_AHEAD_SECONDS = 90;
const MAX_QUEUED_BYTES = 24 * 1024 * 1024;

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
    this.video = video;
    this.reader = reader;
    this.startSeconds = startSeconds || 0;
    this.onFatal = onFatal;
    this.durationHint = durationHint || 0;
    this.closed = false;
    this.ready = false;
    this.gen = 0;
    this.tracks = [];
    this.eof = false;
    this.notes = [];
    this.source = null;
  }

  async start() {
    if (!window.MediaSource) throw new UnsupportedError('הדפדפן לא תומך בניגון הזרמה');
    const head = new Uint8Array(await this.reader.read(0, Math.min(64 * 1024, this.reader.size)));
    if (isMp4(head)) {
      if (!window.MP4Box) throw new UnsupportedError('רכיב הניגון לא נטען');
      this.source = new Mp4Source(this);
    } else if (isMkv(head)) this.source = new MkvSource(this);
    else throw new UnsupportedError(formatName(head));

    this.ms = new MediaSource();
    this.objectUrl = URL.createObjectURL(this.ms);
    this.video.src = this.objectUrl;
    await new Promise((resolve) => this.ms.addEventListener('sourceopen', resolve, { once: true }));
    await this.source.open();
    this.feed();
  }

  // ---- Subtitles (text tracks inside MKV files) ----

  /** [{ number, label, hebrew, isDefault, forced }] */
  get subtitles() {
    return (this.source && this.source.subtitles) || [];
  }

  selectSubtitle(number) {
    if (this.source && this.source.subtitles) this.source.selectedSubtitle = number;
  }

  get selectedSubtitle() {
    return this.source ? this.source.selectedSubtitle : null;
  }

  /** Lines to show at the video's current time, or null. */
  subtitleLines() {
    return this.source && this.source.subtitleLines ? this.source.subtitleLines(this.video.currentTime) : null;
  }

  // ---- Used by the sources ----

  setDuration(seconds) {
    if (!(seconds > 0) || !isFinite(seconds)) seconds = this.durationHint;
    if (!(seconds > 0)) return;
    try {
      this.ms.duration = seconds;
    } catch (e) {
      // ignore
    }
  }

  /** Adds a decoder buffer for one track; null if the TV can't decode it. */
  addTrack(kind, codec) {
    const mime = kind + '/mp4; codecs="' + codec + '"';
    if (!window.MediaSource.isTypeSupported(mime)) return null;
    const sb = this.ms.addSourceBuffer(mime);
    const rec = { sb, queue: [], queuedBytes: 0, kind };
    sb.addEventListener('updateend', () => {
      // A video whose first frame starts slightly after 0 would wait forever at 0: step over the gap.
      const b = this.video.buffered;
      if (b.length && this.video.currentTime < b.start(0) && b.start(0) - this.video.currentTime < 1.5) this.video.currentTime = b.start(0);
      this.pump(rec);
      this.evict(rec);
      this.maybeEnd();
    });
    sb.addEventListener('error', () => this.fail(new Error('שגיאת פענוח של ' + (kind === 'video' ? 'הווידאו' : 'השמע'))));
    this.tracks.push(rec);
    return rec;
  }

  push(rec, buffer) {
    rec.queue.push(buffer);
    rec.queuedBytes += buffer.byteLength;
    this.pump(rec);
  }

  // ---- Feeding ----

  async feed() {
    while (!this.closed) {
      try {
        if (this.ready && (this.bufferedAhead() > AHEAD_SECONDS || this.queuedBytes() > MAX_QUEUED_BYTES)) {
          await sleep(300);
          continue;
        }
        if (this.eof) {
          await sleep(300);
          continue;
        }
        const gen = this.gen;
        const more = await this.source.step(gen);
        if (this.closed) return;
        if (!more && gen === this.gen) {
          if (!this.ready) {
            this.fail(new UnsupportedError('הקובץ פגום: לא נמצא בו מידע על הסרטון'));
            return;
          }
          this.eof = true;
          this.source.flush();
          this.maybeEnd();
        }
      } catch (e) {
        if (this.closed || e.code === 499) return;
        this.fail(e);
        return;
      }
    }
  }

  /** Jumps to a time; the source restarts at the key frame before it. */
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
    this.eof = false;
    this.source.seek(seconds);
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
    if (this.source) this.source.destroy();
    this.video.removeAttribute('src');
    try {
      this.video.load();
    } catch (e) {
      // ignore
    }
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
  }
}

// ---- MP4 through mp4box.js ----

class Mp4Source {
  constructor(player) {
    this.p = player;
    this.nextPos = 0;
    this.pendingNext = null;
  }

  async open() {
    const mp4 = window.MP4Box.createFile();
    this.mp4 = mp4;
    mp4.onError = (e) => this.p.fail(new Error('קובץ הווידאו פגום: ' + e));
    mp4.onReady = (info) => this.onReady(info);
    mp4.onSegment = (id, rec, buffer, sampleNum) => {
      mp4.releaseUsedSamples(id, sampleNum);
      this.p.push(rec, buffer);
    };
  }

  onReady(info) {
    const p = this.p;
    const video = info.videoTracks && info.videoTracks[0];
    const audio = info.audioTracks && info.audioTracks[0];
    if (!video) {
      p.fail(new UnsupportedError('לא נמצא ערוץ וידאו בקובץ'));
      return;
    }
    let duration = info.duration && info.timescale ? info.duration / info.timescale : 0;
    if (!(duration > 0) && video.duration && video.timescale) duration = video.duration / video.timescale;
    p.setDuration(duration);
    const vrec = p.addTrack('video', video.codec);
    if (!vrec) {
      p.fail(new UnsupportedError('הקידוד של הסרטון (' + video.codec + ') לא נתמך בטלוויזיה'));
      return;
    }
    this.mp4.setSegmentOptions(video.id, vrec, { nbSamples: 90 });
    if (audio) {
      const arec = p.addTrack('audio', audio.codec);
      if (arec) this.mp4.setSegmentOptions(audio.id, arec, { nbSamples: 150 });
      else p.notes.push('השמע בקידוד ' + audio.codec + ' לא נתמך, הסרטון יתנגן בלי קול');
    }
    for (const seg of this.mp4.initializeSegmentation()) p.push(seg.user, seg.buffer);
    this.mp4.start();
    p.ready = true;
    const s = this.mp4.seek(p.startSeconds, true);
    this.pendingNext = s.offset;
    if (p.startSeconds > 0) p.video.currentTime = p.startSeconds;
  }

  async step(gen) {
    const size = this.p.reader.size;
    if (this.nextPos >= size) return false;
    const at = this.nextPos;
    const buffer = await this.p.reader.read(at, CHUNK);
    if (gen !== this.p.gen || this.p.closed) return true; // a seek happened while reading
    buffer.fileStart = at;
    const next = this.mp4.appendBuffer(buffer);
    if (this.pendingNext != null) {
      this.nextPos = this.pendingNext;
      this.pendingNext = null;
    } else {
      this.nextPos = typeof next === 'number' && next !== at ? next : at + buffer.byteLength;
    }
    return true;
  }

  seek(seconds) {
    const s = this.mp4.seek(seconds, true);
    this.nextPos = s.offset;
    this.pendingNext = null;
  }

  flush() {
    if (this.mp4) this.mp4.flush();
  }

  destroy() {
    try {
      if (this.mp4) this.mp4.stop();
    } catch (e) {
      // ignore
    }
    this.mp4 = null;
  }
}

// ---- MKV through our demuxer and fMP4 writer ----

class MkvSource {
  constructor(player) {
    this.p = player;
    this.mkv = new MkvDemuxer(player.reader);
    this.nextPos = 0;
    this.needKey = true;
    this.reorderDelay = -1; // video decode delay in 90 kHz ticks, fixed after the first fragment
    this.subtitles = [];
    this.selectedSubtitle = null;
    this.cues = new Map(); // track number -> [{ start, end, lines }] sorted by start
  }

  async open() {
    const p = this.p;
    const mkv = this.mkv;
    await mkv.open();
    p.setDuration(mkv.duration);

    const videoTracks = mkv.tracks.filter((t) => t.type === 1 && t.enabled);
    const vt = videoTracks.find((t) => t.isDefault) || videoTracks[0];
    if (!vt) throw new UnsupportedError('לא נמצא ערוץ וידאו בקובץ');
    const vdesc = mkv.describe(vt);
    if (vdesc.unsupported) throw new UnsupportedError(vdesc.unsupported);
    this.videoFrameSeconds = vt.defaultDuration ? vt.defaultDuration / 1e9 : 0;

    // All decoder buffers must exist before the first data goes in, so choose the audio track now.
    // AC-3 / E-AC-3 describe themselves only in their frames: look at the first clusters for one.
    const audioTracks = mkv.tracks.filter((t) => t.type === 2 && t.enabled).sort((a, b) => (b.isDefault ? 1 : 0) - (a.isDefault ? 1 : 0));
    const firstFrames = new Map();
    if (audioTracks.some((t) => t.codecId === 'A_AC3' || t.codecId === 'A_EAC3')) {
      let pos = mkv.firstCluster;
      for (let i = 0; i < 3 && pos < mkv.segmentEnd; i++) {
        const c = await mkv.readCluster(pos, () => 0);
        if (!c) break;
        for (const fr of c.frames) if (!firstFrames.has(fr.track)) firstFrames.set(fr.track, fr.data.slice());
        if (audioTracks.every((t) => firstFrames.has(t.number))) break;
        pos = c.next;
      }
    }

    const vrec = p.addTrack('video', vdesc.codec);
    if (!vrec) throw new UnsupportedError('הקידוד של הסרטון (' + vdesc.codec + ') לא נתמך בטלוויזיה');
    this.video = { track: vt, desc: { ...vdesc, id: 1 }, rec: vrec, seq: 0 };

    this.audio = null;
    const reasons = [];
    for (const t of audioTracks) {
      const first = firstFrames.get(t.number);
      const data = first && t.stripped ? concatBytes(t.stripped, first) : first;
      const desc = mkv.describe(t, data);
      if (desc.unsupported) {
        reasons.push(desc.unsupported);
        continue;
      }
      const rec = p.addTrack('audio', desc.codec);
      if (!rec) {
        reasons.push('השמע בקידוד ' + desc.codec + ' לא נתמך בטלוויזיה');
        continue;
      }
      this.audio = { track: t, desc: { ...desc, id: 2 }, rec, seq: 0 };
      break;
    }
    if (!this.audio && reasons.length) p.notes.push(reasons[0] + ', הסרטון יתנגן בלי קול');

    this.subtitles = subtitleTracks(mkv.tracks);
    for (const t of this.subtitles) this.cues.set(t.number, []);

    p.push(vrec, initSegment(this.video.desc));
    if (this.audio) p.push(this.audio.rec, initSegment(this.audio.desc));

    this.nextPos = await mkv.clusterFor(p.startSeconds, vt.number);
    p.ready = true;
    if (p.startSeconds > 0) p.video.currentTime = p.startSeconds;
  }

  frameSeconds(trackNumber) {
    if (this.audio && trackNumber === this.audio.track.number) return this.audio.desc.frameSamples / this.audio.desc.rate;
    const t = this.mkv.tracks.find((x) => x.number === trackNumber);
    return t && t.defaultDuration ? t.defaultDuration / 1e9 : 0;
  }

  async step(gen) {
    if (this.seeking) {
      await this.seeking;
      return true;
    }
    const cluster = await this.mkv.readCluster(this.nextPos, (n) => this.frameSeconds(n));
    if (gen !== this.p.gen || this.p.closed) return true;
    if (!cluster) return false;
    this.nextPos = cluster.next;
    if (!cluster.frames.length) return true;
    if (this.subtitles.length) this.collectCues(cluster.frames);
    this.emitVideo(cluster.frames.filter((f) => f.track === this.video.track.number));
    if (this.audio) this.emitAudio(cluster.frames.filter((f) => f.track === this.audio.track.number));
    return true;
  }

  emitVideo(frames) {
    const v = this.video;
    if (this.needKey) {
      const k = frames.findIndex((f) => f.key);
      if (k < 0) return;
      frames = frames.slice(k);
      this.needKey = false;
    }
    if (!frames.length) return;
    const ticks = (s) => Math.round(s * 90000);
    const pts = frames.map((f) => ticks(f.time));
    const sorted = pts.slice().sort((a, b) => a - b);
    let frameTicks = this.videoFrameSeconds ? ticks(this.videoFrameSeconds) : 0;
    if (!frameTicks) {
      const diffs = [];
      for (let i = 1; i < sorted.length; i++) if (sorted[i] > sorted[i - 1]) diffs.push(sorted[i] - sorted[i - 1]);
      diffs.sort((a, b) => a - b);
      frameTicks = diffs.length ? diffs[diffs.length >> 1] : 3750;
    }
    // Matroska stores presentation times; MP4 needs decode times too. Decode times are the presentation
    // times in sorted order, and presentation is shown a fixed delay D later, so every frame (B-frames
    // included) is decoded before it is shown. Audio gets the same delay to stay in sync.
    if (this.reorderDelay < 0) {
      let need = 0;
      for (let i = 0; i < pts.length; i++) need = Math.max(need, sorted[i] - pts[i]);
      this.reorderDelay = Math.max(need, 2 * frameTicks);
    }
    const D = this.reorderDelay;
    const samples = frames.map((f, i) => {
      const dts = sorted[i];
      const next = i + 1 < sorted.length ? sorted[i + 1] : dts + frameTicks;
      return { data: this.strip(v.track, f.data), duration: next - dts, cto: Math.max(0, pts[i] + D - dts), key: f.key };
    });
    v.seq++;
    this.p.push(v.rec, mediaSegment(v.desc, v.seq, sorted[0], samples));
  }

  /** The presentation delay of the video, in seconds (see emitVideo). */
  get delaySeconds() {
    return this.reorderDelay > 0 ? this.reorderDelay / 90000 : 0;
  }

  emitAudio(frames) {
    const a = this.audio;
    if (!frames.length) return;
    const rate = a.desc.timescale;
    const t = (s) => Math.round(s * rate);
    const samples = frames.map((f, i) => {
      const start = t(f.time);
      const next = i + 1 < frames.length ? t(frames[i + 1].time) : start + a.desc.frameSamples;
      return { data: this.strip(a.track, f.data), duration: next > start ? next - start : a.desc.frameSamples, key: true };
    });
    a.seq++;
    this.p.push(a.rec, mediaSegment(a.desc, a.seq, t(frames[0].time + this.delaySeconds), samples));
  }

  collectCues(frames) {
    for (const f of frames) {
      const list = this.cues.get(f.track);
      if (!list) continue;
      const t = this.subtitles.find((x) => x.number === f.track);
      const track = this.mkv.tracks.find((x) => x.number === f.track);
      const data = track && track.stripped ? concatBytes(track.stripped, f.data) : f.data;
      const lines = subtitleText(data, t.ass);
      if (!lines.length) continue;
      const cue = { start: f.time, end: f.duration > 0 ? f.time + f.duration : 0, lines };
      // Insert in order; the same cue read twice (after a seek) is kept once.
      let i = list.length;
      while (i > 0 && list[i - 1].start > cue.start) i--;
      if (i > 0 && list[i - 1].start === cue.start && list[i - 1].lines.join() === cue.lines.join()) continue;
      list.splice(i, 0, cue);
      if (list.length > 4000) list.splice(0, 1000);
    }
  }

  /** Subtitle lines at video time t (the video is shown D seconds late, see emitVideo). */
  subtitleLines(t) {
    const list = this.selectedSubtitle != null ? this.cues.get(this.selectedSubtitle) : null;
    if (!list || !list.length) return null;
    const time = t - this.delaySeconds;
    let lo = 0;
    let hi = list.length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid].start <= time) {
        found = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    const out = [];
    // Several cues can overlap (ASS often has two lines as separate events).
    for (let i = found; i >= 0 && i > found - 4; i--) {
      const c = list[i];
      const next = list[i + 1];
      const end = c.end > 0 ? c.end : Math.min(c.start + 5, next ? next.start : c.start + 5);
      if (c.start <= time && time < end) out.unshift(...c.lines);
    }
    return out.length ? out : null;
  }

  strip(track, data) {
    return track.stripped ? concatBytes(track.stripped, data) : data.slice();
  }

  seek(seconds) {
    this.needKey = true;
    const gen = this.p.gen;
    // Finding the cluster may need the seek index from the end of the file; step() waits for it.
    const seeking = this.mkv.clusterFor(seconds, this.video.track.number).then((pos) => {
      if (gen === this.p.gen) this.nextPos = pos;
    });
    this.seeking = seeking;
    seeking.then(() => {
      if (this.seeking === seeking) this.seeking = null;
    });
  }

  flush() {}

  destroy() {}
}

function concatBytes(a, b) {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

function isMp4(head) {
  if (head.length < 12) return false;
  const type = String.fromCharCode(head[4], head[5], head[6], head[7]);
  return type === 'ftyp' || type === 'moov' || type === 'mdat' || type === 'free' || type === 'wide' || type === 'skip';
}

function formatName(head) {
  if (head[0] === 0x47) return 'קבצי TS עדיין לא נתמכים בטלוויזיה';
  if (head[0] === 0x52 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x46) return 'קבצי AVI לא נתמכים בטלוויזיה';
  return 'פורמט הקובץ לא נתמך בטלוויזיה';
}
