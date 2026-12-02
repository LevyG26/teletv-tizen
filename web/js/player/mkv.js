// Matroska (MKV/WebM) demuxer: reads the header, tracks, seek index (Cues) and clusters of frames
// from a TdFileReader, and describes each track in the form the fMP4 writer needs.

const ID = {
  EBML: 0x1a45dfa3,
  Segment: 0x18538067,
  SeekHead: 0x114d9b74,
  Seek: 0x4dbb,
  SeekID: 0x53ab,
  SeekPosition: 0x53ac,
  Info: 0x1549a966,
  TimecodeScale: 0x2ad7b1,
  Duration: 0x4489,
  Tracks: 0x1654ae6b,
  TrackEntry: 0xae,
  TrackNumber: 0xd7,
  TrackType: 0x83,
  CodecID: 0x86,
  CodecPrivate: 0x63a2,
  DefaultDuration: 0x23e383,
  FlagDefault: 0x88,
  FlagEnabled: 0xb9,
  Language: 0x22b59c,
  Name: 0x536e,
  Video: 0xe0,
  PixelWidth: 0xb0,
  PixelHeight: 0xba,
  Audio: 0xe1,
  SamplingFrequency: 0xb5,
  OutputSamplingFrequency: 0x78b5,
  Channels: 0x9f,
  ContentEncodings: 0x6d80,
  ContentEncoding: 0x6240,
  ContentCompression: 0x5034,
  ContentCompAlgo: 0x4254,
  ContentCompSettings: 0x4255,
  ContentEncryption: 0x5035,
  Cues: 0x1c53bb6b,
  CuePoint: 0xbb,
  CueTime: 0xb3,
  CueTrackPositions: 0xb7,
  CueTrack: 0xf7,
  CueClusterPosition: 0xf1,
  Cluster: 0x1f43b675,
  Timecode: 0xe7,
  SimpleBlock: 0xa3,
  BlockGroup: 0xa0,
  Block: 0xa1,
  ReferenceBlock: 0xfb,
  BlockDuration: 0x9b,
  LanguageIETF: 0x22b59d,
  FlagForced: 0x55aa,
};

const CLUSTER_ID_BYTES = [0x1f, 0x43, 0xb6, 0x75];
const UNKNOWN = -1;

// ---- EBML primitives ----

function readId(b, p) {
  const first = b[p];
  if (first === undefined) return null;
  let len = 1;
  while (len <= 4 && !(first & (0x80 >> (len - 1)))) len++;
  if (len > 4 || p + len > b.length) return null;
  let v = 0;
  for (let i = 0; i < len; i++) v = v * 256 + b[p + i];
  return { id: v, len };
}

function readSize(b, p) {
  const first = b[p];
  if (first === undefined) return null;
  let len = 1;
  while (len <= 8 && !(first & (0x80 >> (len - 1)))) len++;
  if (len > 8 || p + len > b.length) return null;
  let v = first & (0xff >> len);
  let allOnes = v === 0xff >> len;
  for (let i = 1; i < len; i++) {
    v = v * 256 + b[p + i];
    if (b[p + i] !== 0xff) allOnes = false;
  }
  return { size: allOnes ? UNKNOWN : v, len };
}

/** Element header at p: { id, size, start (data offset), end } or null if incomplete. */
function header(b, p, base = 0) {
  const id = readId(b, p);
  if (!id) return null;
  const size = readSize(b, p + id.len);
  if (!size) return null;
  const start = p + id.len + size.len;
  return { id: id.id, size: size.size, start: base + start, end: size.size === UNKNOWN ? UNKNOWN : base + start + size.size, hlen: id.len + size.len };
}

function uint(b, p, n) {
  let v = 0;
  for (let i = 0; i < n; i++) v = v * 256 + b[p + i];
  return v;
}

function float(b, p, n) {
  const dv = new DataView(b.buffer, b.byteOffset + p, n);
  return n === 4 ? dv.getFloat32(0) : n === 8 ? dv.getFloat64(0) : 0;
}

function str(b, p, n) {
  let s = '';
  for (let i = 0; i < n && b[p + i]; i++) s += String.fromCharCode(b[p + i]);
  return s;
}

/** Iterates the children of an element held fully in b[from..to). */
function* children(b, from, to) {
  let p = from;
  while (p < to) {
    const h = header(b, p);
    if (!h || h.size === UNKNOWN || h.end > to) return;
    yield h;
    p = h.end;
  }
}

// ---- Codec details ----

const AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

function hex2(n) {
  return n.toString(16).padStart(2, '0');
}

function avcCodec(c) {
  return 'avc1.' + hex2(c[1]) + hex2(c[2]) + hex2(c[3]);
}

function hevcCodec(c) {
  const space = c[1] >> 6;
  const tier = (c[1] >> 5) & 1;
  const profile = c[1] & 0x1f;
  let compat = uint(c, 2, 4);
  let reversed = 0;
  for (let i = 0; i < 32; i++) {
    reversed = (reversed << 1) | (compat & 1);
    compat >>>= 1;
  }
  const constraints = Array.from(c.subarray(6, 12));
  while (constraints.length && constraints[constraints.length - 1] === 0) constraints.pop();
  const level = c[12];
  return (
    'hvc1.' +
    (space ? 'ABC'[space - 1] : '') +
    profile +
    '.' +
    (reversed >>> 0).toString(16) +
    '.' +
    (tier ? 'H' : 'L') +
    level +
    constraints.map((x) => '.' + x.toString(16)).join('')
  );
}

function aacConfigFromCodecId(codecId, rate, channels) {
  const ot = /SBR/.test(codecId) ? 5 : /MAIN/.test(codecId) ? 1 : /SSR/.test(codecId) ? 3 : 2;
  let idx = AAC_RATES.indexOf(rate);
  if (idx < 0) idx = 4;
  return new Uint8Array([(ot << 3) | (idx >> 1), ((idx & 1) << 7) | ((channels & 0xf) << 3)]);
}

class BitReader {
  constructor(b, p) {
    this.b = b;
    this.pos = p * 8;
  }
  read(n) {
    let v = 0;
    for (let i = 0; i < n; i++) {
      const byte = this.b[this.pos >> 3] || 0;
      v = (v << 1) | ((byte >> (7 - (this.pos & 7))) & 1);
      this.pos++;
    }
    return v;
  }
}

const AC3_RATES = [48000, 44100, 32000];
const ACMOD_CHANNELS = [2, 1, 2, 3, 3, 4, 4, 5];

/** dac3 box payload from the first AC-3 frame. */
function dac3(frame) {
  const r = new BitReader(frame, 4); // after syncword + crc1
  const fscod = r.read(2);
  const frmsizecod = r.read(6);
  const bsid = r.read(5);
  const bsmod = r.read(3);
  const acmod = r.read(3);
  if ((acmod & 1) && acmod !== 1) r.read(2);
  if (acmod & 4) r.read(2);
  if (acmod === 2) r.read(2);
  const lfeon = r.read(1);
  const bitRateCode = frmsizecod >> 1;
  const out = new Uint8Array(3);
  const v = (fscod << 22) | (bsid << 17) | (bsmod << 14) | (acmod << 11) | (lfeon << 10) | (bitRateCode << 5);
  out[0] = (v >> 16) & 0xff;
  out[1] = (v >> 8) & 0xff;
  out[2] = v & 0xff;
  return { config: out, rate: AC3_RATES[fscod] || 48000, channels: ACMOD_CHANNELS[acmod] + lfeon };
}

/** dec3 box payload from the first E-AC-3 frame (one independent substream). */
function dec3(frame) {
  const r = new BitReader(frame, 2);
  r.read(2); // strmtyp
  r.read(3); // substreamid
  const frmsiz = r.read(11);
  const fscod = r.read(2);
  let numblkscod = 3;
  let rate = AC3_RATES[fscod] || 48000;
  if (fscod === 3) {
    const fscod2 = r.read(2);
    rate = [24000, 22050, 16000][fscod2] || 24000;
  } else numblkscod = r.read(2);
  const acmod = r.read(3);
  const lfeon = r.read(1);
  const bsid = r.read(5);
  const blocks = [1, 2, 3, 6][numblkscod];
  const bytes = (frmsiz + 1) * 2;
  const dataRate = Math.round((bytes * 8 * rate) / (blocks * 256) / 1000);
  // data_rate(13) num_ind_sub(3) | fscod(2) bsid(5) reserved(1) asvc(1) bsmod(3) acmod(3) lfeon(1) reserved(3) num_dep_sub(4) reserved(1)
  const out = new Uint8Array(5);
  const a = (dataRate << 3) | 0;
  out[0] = (a >> 8) & 0xff;
  out[1] = a & 0xff;
  out[2] = (fscod << 6) | (bsid << 1);
  out[3] = (0 << 7) | (0 << 4) | (acmod << 1) | lfeon;
  out[4] = 0;
  return { config: out, rate, channels: ACMOD_CHANNELS[acmod] + lfeon, frameSamples: blocks * 256 };
}

/** dOps box payload from an OpusHead (Matroska CodecPrivate, little-endian). */
function dOps(head) {
  const dv = new DataView(head.buffer, head.byteOffset, head.length);
  const channels = head[9];
  const preSkip = dv.getUint16(10, true);
  const rate = dv.getUint32(12, true);
  const gain = dv.getInt16(16, true);
  const family = head[18];
  const out = [0, channels, preSkip >> 8, preSkip & 0xff, (rate >>> 24) & 0xff, (rate >> 16) & 0xff, (rate >> 8) & 0xff, rate & 0xff, (gain >> 8) & 0xff, gain & 0xff, family];
  if (family !== 0) for (let i = 19; i < head.length; i++) out.push(head[i]);
  return { config: new Uint8Array(out), channels };
}

// ---- Demuxer ----

export class MkvDemuxer {
  constructor(reader) {
    this.reader = reader;
    this.size = reader.size;
    this.timecodeScale = 1000000;
    this.duration = 0;
    this.tracks = [];
    this.cues = null;
    this.cuesPos = 0;
    this.firstCluster = 0;
    this.segmentStart = 0;
    this.segmentEnd = this.size;
  }

  async bytes(pos, n) {
    return new Uint8Array(await this.reader.read(pos, Math.min(n, this.size - pos)));
  }

  async headerAt(pos) {
    const b = await this.bytes(pos, 16);
    return header(b, 0, pos);
  }

  async open() {
    const head = await this.bytes(0, 64);
    const ebml = header(head, 0);
    if (!ebml || ebml.id !== ID.EBML) throw new Error('not a Matroska file');
    const seg = await this.headerAt(ebml.end);
    if (!seg || seg.id !== ID.Segment) throw new Error('no Matroska segment');
    this.segmentStart = seg.start;
    this.segmentEnd = seg.size === UNKNOWN ? this.size : Math.min(this.size, seg.end);

    const seeks = {};
    let info = null;
    let tracks = null;
    let pos = this.segmentStart;
    for (let guard = 0; pos < this.segmentEnd && guard < 64; guard++) {
      const h = await this.headerAt(pos);
      if (!h) break;
      if (h.id === ID.Cluster) {
        this.firstCluster = pos;
        break;
      }
      if (h.size === UNKNOWN) break;
      if (h.id === ID.SeekHead) {
        const b = await this.bytes(h.start, h.size);
        for (const s of children(b, 0, b.length)) {
          if (s.id !== ID.Seek) continue;
          let sid = 0;
          let spos = 0;
          for (const c of children(b, s.start, s.end)) {
            if (c.id === ID.SeekID) sid = uint(b, c.start, c.size);
            if (c.id === ID.SeekPosition) spos = uint(b, c.start, c.size);
          }
          if (sid) seeks[sid] = this.segmentStart + spos;
        }
      } else if (h.id === ID.Info) info = await this.bytes(h.start, h.size);
      else if (h.id === ID.Tracks) tracks = await this.bytes(h.start, h.size);
      else if (h.id === ID.Cues) this.cuesPos = pos;
      pos = h.end;
    }
    if (!info && seeks[ID.Info]) info = await this.elementData(seeks[ID.Info]);
    if (!tracks && seeks[ID.Tracks]) tracks = await this.elementData(seeks[ID.Tracks]);
    if (!this.cuesPos && seeks[ID.Cues]) this.cuesPos = seeks[ID.Cues];
    if (!this.firstCluster && seeks[ID.Cluster]) this.firstCluster = seeks[ID.Cluster];
    if (!tracks) throw new Error('no track list in the file');
    if (!this.firstCluster) this.firstCluster = await this.scanForCluster(pos);

    if (info) {
      for (const c of children(info, 0, info.length)) {
        if (c.id === ID.TimecodeScale) this.timecodeScale = uint(info, c.start, c.size);
        if (c.id === ID.Duration) this.durationRaw = float(info, c.start, c.size);
      }
      if (this.durationRaw) this.duration = (this.durationRaw * this.timecodeScale) / 1e9;
    }
    for (const t of children(tracks, 0, tracks.length)) if (t.id === ID.TrackEntry) this.tracks.push(this.parseTrack(tracks, t));
  }

  async elementData(pos) {
    const h = await this.headerAt(pos);
    if (!h || h.size === UNKNOWN) return null;
    return this.bytes(h.start, h.size);
  }

  parseTrack(b, t) {
    const track = { number: 0, type: 0, codecId: '', priv: null, defaultDuration: 0, isDefault: true, enabled: true, width: 0, height: 0, rate: 8000, channels: 1, stripped: null, encrypted: false, compressed: false };
    for (const c of children(b, t.start, t.end)) {
      switch (c.id) {
        case ID.TrackNumber:
          track.number = uint(b, c.start, c.size);
          break;
        case ID.TrackType:
          track.type = uint(b, c.start, c.size);
          break;
        case ID.CodecID:
          track.codecId = str(b, c.start, c.size);
          break;
        case ID.CodecPrivate:
          track.priv = b.slice(c.start, c.end);
          break;
        case ID.DefaultDuration:
          track.defaultDuration = uint(b, c.start, c.size);
          break;
        case ID.FlagDefault:
          track.isDefault = uint(b, c.start, c.size) === 1;
          break;
        case ID.FlagEnabled:
          track.enabled = uint(b, c.start, c.size) === 1;
          break;
        case ID.Language:
          track.language = str(b, c.start, c.size);
          break;
        case ID.LanguageIETF:
          track.languageIetf = str(b, c.start, c.size);
          break;
        case ID.Name:
          track.name = new TextDecoder().decode(b.subarray(c.start, c.end));
          break;
        case ID.FlagForced:
          track.forced = uint(b, c.start, c.size) === 1;
          break;
        case ID.Video:
          for (const v of children(b, c.start, c.end)) {
            if (v.id === ID.PixelWidth) track.width = uint(b, v.start, v.size);
            if (v.id === ID.PixelHeight) track.height = uint(b, v.start, v.size);
          }
          break;
        case ID.Audio:
          for (const a of children(b, c.start, c.end)) {
            if (a.id === ID.SamplingFrequency) track.rate = Math.round(float(b, a.start, a.size));
            if (a.id === ID.Channels) track.channels = uint(b, a.start, a.size);
          }
          break;
        case ID.ContentEncodings:
          for (const e of children(b, c.start, c.end)) {
            if (e.id !== ID.ContentEncoding) continue;
            for (const x of children(b, e.start, e.end)) {
              if (x.id === ID.ContentEncryption) track.encrypted = true;
              if (x.id !== ID.ContentCompression) continue;
              let algo = 0;
              let settings = null;
              for (const y of children(b, x.start, x.end)) {
                if (y.id === ID.ContentCompAlgo) algo = uint(b, y.start, y.size);
                if (y.id === ID.ContentCompSettings) settings = b.slice(y.start, y.end);
              }
              if (algo === 3) track.stripped = settings;
              else track.compressed = true;
            }
          }
          break;
        default:
          break;
      }
    }
    return track;
  }

  /**
   * Describes a track for the fMP4 writer, or returns { unsupported: reason }.
   * firstFrame is needed for AC-3 / E-AC-3, whose settings live in the frames.
   */
  describe(track, firstFrame) {
    if (track.encrypted || track.compressed) return { unsupported: 'הקובץ מוצפן או דחוס' };
    const id = track.codecId;
    if (track.type === 1) {
      const base = { kind: 'video', timescale: 90000, width: track.width, height: track.height };
      if (id === 'V_MPEG4/ISO/AVC' && track.priv) return { ...base, entry: 'avc1', config: track.priv, codec: avcCodec(track.priv) };
      if (id === 'V_MPEGH/ISO/HEVC' && track.priv) return { ...base, entry: 'hvc1', config: track.priv, codec: hevcCodec(track.priv) };
      return { unsupported: 'קידוד הווידאו ' + id.replace(/^V_/, '') + ' לא נתמך' };
    }
    if (track.type === 2) {
      if (id.startsWith('A_AAC')) {
        const config = track.priv && track.priv.length >= 2 ? track.priv : aacConfigFromCodecId(id, track.rate, track.channels);
        const ot = config[0] >> 3;
        return { kind: 'audio', entry: 'mp4a', objectType: 0x40, config, timescale: track.rate, rate: track.rate, channels: track.channels, codec: 'mp4a.40.' + ot, frameSamples: 1024 };
      }
      if (id === 'A_MPEG/L3') return { kind: 'audio', entry: 'mp4a', objectType: 0x6b, config: null, timescale: track.rate, rate: track.rate, channels: track.channels, codec: 'mp4a.6B', frameSamples: 1152 };
      if (id === 'A_AC3' && firstFrame) {
        const d = dac3(firstFrame);
        return { kind: 'audio', entry: 'ac-3', config: d.config, timescale: d.rate, rate: d.rate, channels: d.channels, codec: 'ac-3', frameSamples: 1536 };
      }
      if (id === 'A_EAC3' && firstFrame) {
        const d = dec3(firstFrame);
        return { kind: 'audio', entry: 'ec-3', config: d.config, timescale: d.rate, rate: d.rate, channels: d.channels, codec: 'ec-3', frameSamples: d.frameSamples };
      }
      if (id === 'A_OPUS' && track.priv) {
        const d = dOps(track.priv);
        return { kind: 'audio', entry: 'Opus', config: d.config, timescale: 48000, rate: 48000, channels: d.channels, codec: 'opus', frameSamples: 960 };
      }
      return { unsupported: 'השמע בקידוד ' + id.replace(/^A_/, '') + ' לא נתמך' };
    }
    return { unsupported: 'track type ' + track.type };
  }

  /** Loads the seek index (Cues): [{ time (seconds), pos }] sorted by time. */
  async loadCues(videoTrack) {
    if (this.cues) return this.cues;
    this.cues = [];
    if (!this.cuesPos) return this.cues;
    try {
      const b = await this.elementData(this.cuesPos);
      if (!b) return this.cues;
      for (const cp of children(b, 0, b.length)) {
        if (cp.id !== ID.CuePoint) continue;
        let time = -1;
        for (const c of children(b, cp.start, cp.end)) {
          if (c.id === ID.CueTime) time = uint(b, c.start, c.size);
          if (c.id !== ID.CueTrackPositions) continue;
          let track = 0;
          let pos = -1;
          for (const x of children(b, c.start, c.end)) {
            if (x.id === ID.CueTrack) track = uint(b, x.start, x.size);
            if (x.id === ID.CueClusterPosition) pos = uint(b, x.start, x.size);
          }
          if (time >= 0 && pos >= 0 && (!videoTrack || track === videoTrack)) this.cues.push({ time: (time * this.timecodeScale) / 1e9, pos: this.segmentStart + pos });
        }
      }
      this.cues.sort((a, b2) => a.time - b2.time);
    } catch (e) {
      this.cues = [];
    }
    return this.cues;
  }

  /** Position of the cluster to start from for time t (seconds). */
  async clusterFor(t, videoTrack) {
    if (t <= 0) return this.firstCluster;
    const cues = await this.loadCues(videoTrack);
    if (cues.length) {
      let best = cues[0];
      for (const c of cues) {
        if (c.time <= t) best = c;
        else break;
      }
      return best.pos;
    }
    // No index: estimate from the bitrate and find the next cluster from there.
    if (this.duration > 0) {
      const span = this.segmentEnd - this.firstCluster;
      const guess = this.firstCluster + Math.floor((span * Math.max(0, t - 5)) / this.duration);
      return this.scanForCluster(Math.max(this.firstCluster, guess));
    }
    return this.firstCluster;
  }

  /** Finds the next Cluster element at or after pos. */
  async scanForCluster(pos) {
    const CHUNK = 1024 * 1024;
    for (let p = pos; p < this.segmentEnd; p += CHUNK - 4) {
      const b = await this.bytes(p, CHUNK);
      for (let i = 0; i + 4 <= b.length; i++) {
        if (b[i] === CLUSTER_ID_BYTES[0] && b[i + 1] === CLUSTER_ID_BYTES[1] && b[i + 2] === CLUSTER_ID_BYTES[2] && b[i + 3] === CLUSTER_ID_BYTES[3]) {
          const h = header(b, i, p);
          if (h && (h.size === UNKNOWN || h.end <= this.size)) return p + i;
        }
      }
      if (b.length < CHUNK) break;
    }
    return this.segmentEnd;
  }

  /**
   * Reads the cluster at pos. Returns { next, frames: [{ track, time (seconds), key, data }] }
   * or null at the end of the file. Frames of laced blocks get consecutive times.
   */
  async readCluster(pos, frameSeconds) {
    if (pos >= this.segmentEnd) return null;
    const h = await this.headerAt(pos);
    if (!h) return null;
    if (h.id !== ID.Cluster) {
      // Something else between clusters (Cues, Tags...): skip it, or stop at an unknown-size element.
      if (h.size === UNKNOWN) return null;
      return { next: h.end, frames: [] };
    }
    let size = h.size;
    if (size === UNKNOWN) size = Math.min(16 * 1024 * 1024, this.segmentEnd - h.start);
    const b = await this.bytes(h.start, size);
    const frames = [];
    let clusterTime = 0;
    let end = b.length;
    let p = 0;
    while (p < end) {
      const c = header(b, p);
      if (!c || c.size === UNKNOWN || c.end > b.length) break;
      if (h.size === UNKNOWN && (c.id === ID.Cluster || c.id === ID.Cues)) {
        end = p;
        break;
      }
      if (c.id === ID.Timecode) clusterTime = uint(b, c.start, c.size);
      else if (c.id === ID.SimpleBlock) this.parseBlock(b, c.start, c.end, clusterTime, null, frames, frameSeconds);
      else if (c.id === ID.BlockGroup) {
        let block = null;
        let reference = false;
        let duration = 0;
        for (const g of children(b, c.start, c.end)) {
          if (g.id === ID.Block) block = g;
          if (g.id === ID.ReferenceBlock) reference = true;
          if (g.id === ID.BlockDuration) duration = (uint(b, g.start, g.size) * this.timecodeScale) / 1e9;
        }
        if (block) this.parseBlock(b, block.start, block.end, clusterTime, !reference, frames, frameSeconds, duration);
      }
      p = c.end;
    }
    return { next: h.size === UNKNOWN ? h.start + end : h.end, frames };
  }

  parseBlock(b, start, end, clusterTime, keyOverride, out, frameSeconds, duration = 0) {
    const tn = readSize(b, start);
    if (!tn) return;
    const track = tn.size;
    let p = start + tn.len;
    const rel = new DataView(b.buffer, b.byteOffset + p, 2).getInt16(0);
    const flags = b[p + 2];
    p += 3;
    const key = keyOverride != null ? keyOverride : !!(flags & 0x80);
    const lacing = (flags >> 1) & 3;
    const time = ((clusterTime + rel) * this.timecodeScale) / 1e9;
    const sizes = [];
    if (lacing === 0) sizes.push(end - p);
    else {
      const count = b[p] + 1;
      p += 1;
      if (lacing === 1) {
        for (let i = 0; i < count - 1; i++) {
          let s = 0;
          let v;
          do {
            v = b[p++];
            s += v;
          } while (v === 255);
          sizes.push(s);
        }
      } else if (lacing === 3) {
        const first = readSize(b, p);
        p += first.len;
        sizes.push(first.size);
        for (let i = 1; i < count - 1; i++) {
          const d = readSize(b, p);
          p += d.len;
          const bias = Math.pow(2, 7 * d.len - 1) - 1;
          sizes.push(sizes[i - 1] + (d.size - bias));
        }
      } else {
        const each = Math.floor((end - p) / count);
        for (let i = 0; i < count - 1; i++) sizes.push(each);
      }
      sizes.push(end - p - sizes.reduce((a, x) => a + x, 0));
    }
    const step = frameSeconds ? frameSeconds(track) : 0;
    for (let i = 0; i < sizes.length; i++) {
      out.push({ track, time: time + i * step, key: key || i > 0, duration, data: b.subarray(p, p + sizes[i]) });
      p += sizes[i];
    }
  }
}

export function isMkv(head) {
  return head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3;
}

// ---- Subtitles ----

const TEXT_SUBTITLES = new Set(['S_TEXT/UTF8', 'S_TEXT/ASS', 'S_TEXT/SSA', 'S_ASS', 'S_SSA', 'S_TEXT/WEBVTT']);

const LANGUAGE_NAMES = {
  heb: 'עברית', he: 'עברית', iw: 'עברית',
  eng: 'אנגלית', en: 'אנגלית',
  ara: 'ערבית', ar: 'ערבית',
  rus: 'רוסית', ru: 'רוסית',
  fre: 'צרפתית', fra: 'צרפתית', fr: 'צרפתית',
  spa: 'ספרדית', es: 'ספרדית',
  ger: 'גרמנית', deu: 'גרמנית', de: 'גרמנית',
  ita: 'איטלקית', it: 'איטלקית',
  por: 'פורטוגזית', pt: 'פורטוגזית',
  tur: 'טורקית', tr: 'טורקית',
  amh: 'אמהרית', am: 'אמהרית',
};

/** Text subtitle tracks of the file: [{ number, label, hebrew, isDefault, forced, ass }]. Picture subtitles (PGS, VobSub) are left out. */
export function subtitleTracks(tracks) {
  return tracks
    .filter((t) => t.type === 17 && TEXT_SUBTITLES.has(t.codecId))
    .map((t) => {
      const lang = (t.languageIetf || t.language || '').toLowerCase().split('-')[0];
      const name = (t.name || '').trim();
      const hebrew = lang === 'heb' || lang === 'he' || lang === 'iw' || /עברית|hebrew|\bheb\b/i.test(name);
      let label = (hebrew ? 'עברית' : LANGUAGE_NAMES[lang]) || name || lang || 'כתוביות';
      if (name && label !== name && !/^(sdh|forced|full)$/i.test(name) && name.length <= 24) label += ' (' + name + ')';
      return { number: t.number, label, hebrew, isDefault: t.isDefault, forced: !!t.forced, ass: /ASS|SSA/.test(t.codecId) };
    });
}

/** The text of one subtitle frame, as display lines. ASS lines carry 8 fields before the text and style tags. */
export function subtitleText(data, ass) {
  let text = new TextDecoder().decode(data);
  if (ass) {
    const parts = text.split(',');
    if (parts.length >= 9) text = parts.slice(8).join(',');
    text = text
      .replace(/\{[^}]*\}/g, '')
      .replace(/\N/gi, '\n')
      .replace(/\h/g, ' ');
  }
  text = text.replace(/<[^>]+>/g, '').replace(/\r/g, '');
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
}
