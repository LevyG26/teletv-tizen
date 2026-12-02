// Writes fragmented MP4 (init segment + moof/mdat fragments) for Media Source Extensions.
// Used to repackage MKV video, which the TV's decoder can't take directly.

const enc = new TextEncoder();

function u8(n) {
  return new Uint8Array([n & 0xff]);
}
function u16(n) {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, n & 0xffff);
  return b;
}
function u32(n) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n >>> 0);
  return b;
}
function u64(n) {
  const b = new Uint8Array(8);
  const dv = new DataView(b.buffer);
  dv.setUint32(0, Math.floor(n / 4294967296));
  dv.setUint32(4, n % 4294967296);
  return b;
}
function concat(parts) {
  let n = 0;
  for (const p of parts) if (p) n += p.length;
  const out = new Uint8Array(n);
  let i = 0;
  for (const p of parts) {
    if (!p) continue;
    out.set(p, i);
    i += p.length;
  }
  return out;
}
function box(type, ...parts) {
  const body = concat(parts);
  return concat([u32(body.length + 8), enc.encode(type), body]);
}
function full(type, version, flags, ...parts) {
  return box(type, new Uint8Array([version, (flags >> 16) & 255, (flags >> 8) & 255, flags & 255]), ...parts);
}
const MATRIX = () => concat([u32(0x10000), u32(0), u32(0), u32(0), u32(0x10000), u32(0), u32(0), u32(0), u32(0x40000000)]);

// MPEG-4 descriptor with a 4-byte length.
function descriptor(tag, ...parts) {
  const body = concat(parts);
  const n = body.length;
  return concat([u8(tag), new Uint8Array([0x80 | ((n >> 21) & 0x7f), 0x80 | ((n >> 14) & 0x7f), 0x80 | ((n >> 7) & 0x7f), n & 0x7f]), body]);
}

function esds(objectType, dsi) {
  const decConfig = descriptor(
    0x04,
    u8(objectType),
    u8(0x15), // audio stream
    new Uint8Array(3), // buffer size
    u32(0), // max bitrate
    u32(0), // avg bitrate
    dsi && dsi.length ? descriptor(0x05, dsi) : null,
  );
  return full('esds', 0, 0, descriptor(0x03, u16(0), u8(0), decConfig, descriptor(0x06, u8(0x02))));
}

function visualEntry(type, w, h, configBox) {
  return box(
    type,
    new Uint8Array(6),
    u16(1),
    u16(0),
    u16(0),
    new Uint8Array(12),
    u16(w),
    u16(h),
    u32(0x480000),
    u32(0x480000),
    u32(0),
    u16(1),
    new Uint8Array(32),
    u16(0x18),
    u16(0xffff),
    configBox,
  );
}

function audioEntry(type, channels, rate, configBox) {
  return box(type, new Uint8Array(6), u16(1), new Uint8Array(8), u16(channels), u16(16), u16(0), u16(0), u32((rate & 0xffff) << 16 >>> 0), configBox);
}

/**
 * track: { id, kind: 'video'|'audio', timescale, width, height, channels, rate,
 *          entry: 'avc1'|'hvc1'|'hev1'|'mp4a'|'ac-3'|'ec-3'|'Opus', config: Uint8Array, objectType }
 */
export function initSegment(track) {
  let sampleEntry;
  switch (track.entry) {
    case 'avc1':
      sampleEntry = visualEntry('avc1', track.width, track.height, box('avcC', track.config));
      break;
    case 'hvc1':
    case 'hev1':
      sampleEntry = visualEntry(track.entry, track.width, track.height, box('hvcC', track.config));
      break;
    case 'mp4a':
      sampleEntry = audioEntry('mp4a', track.channels, track.rate, esds(track.objectType || 0x40, track.config));
      break;
    case 'ac-3':
      sampleEntry = audioEntry('ac-3', track.channels, track.rate, box('dac3', track.config));
      break;
    case 'ec-3':
      sampleEntry = audioEntry('ec-3', track.channels, track.rate, box('dec3', track.config));
      break;
    case 'Opus':
      sampleEntry = audioEntry('Opus', track.channels, 48000, box('dOps', track.config));
      break;
    default:
      throw new Error('unsupported sample entry ' + track.entry);
  }
  const video = track.kind === 'video';
  const ftyp = box('ftyp', enc.encode('isom'), u32(1), enc.encode('isomiso6mp41'));
  const moov = box(
    'moov',
    full('mvhd', 0, 0, u32(0), u32(0), u32(1000), u32(0), u32(0x10000), u16(0x100), new Uint8Array(10), MATRIX(), new Uint8Array(24), u32(track.id + 1)),
    box(
      'trak',
      full(
        'tkhd',
        0,
        3,
        u32(0),
        u32(0),
        u32(track.id),
        u32(0),
        u32(0),
        new Uint8Array(8),
        u16(0),
        u16(video ? 0 : 1),
        u16(video ? 0 : 0x100),
        u16(0),
        MATRIX(),
        u32(video ? track.width << 16 : 0),
        u32(video ? track.height << 16 : 0),
      ),
      box(
        'mdia',
        full('mdhd', 0, 0, u32(0), u32(0), u32(track.timescale), u32(0), u16(0x55c4), u16(0)),
        full('hdlr', 0, 0, u32(0), enc.encode(video ? 'vide' : 'soun'), new Uint8Array(12), enc.encode(video ? 'VideoHandler\0' : 'SoundHandler\0')),
        box(
          'minf',
          video ? full('vmhd', 0, 1, new Uint8Array(8)) : full('smhd', 0, 0, u32(0)),
          box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))),
          box(
            'stbl',
            full('stsd', 0, 0, u32(1), sampleEntry),
            full('stts', 0, 0, u32(0)),
            full('stsc', 0, 0, u32(0)),
            full('stsz', 0, 0, u32(0), u32(0)),
            full('stco', 0, 0, u32(0)),
          ),
        ),
      ),
    ),
    box('mvex', full('trex', 0, 0, u32(track.id), u32(1), u32(0), u32(0), u32(0))),
  );
  return concat([ftyp, moov]);
}

/**
 * One fragment. samples: [{ data: Uint8Array, duration, cto, key }] in decode order, baseTime in track timescale.
 */
export function mediaSegment(track, sequence, baseTime, samples) {
  const video = track.kind === 'video';
  // data-offset, duration, size, flags, and composition offsets for video
  const flags = 0x000001 | 0x000100 | 0x000200 | 0x000400 | (video ? 0x000800 : 0);
  const entries = [];
  for (const s of samples) {
    entries.push(u32(Math.max(0, Math.round(s.duration))));
    entries.push(u32(s.data.length));
    entries.push(u32(s.key ? 0x02000000 : 0x01010000));
    if (video) entries.push(u32(Math.max(0, Math.round(s.cto || 0))));
  }
  const build = (dataOffset) =>
    box(
      'moof',
      full('mfhd', 0, 0, u32(sequence)),
      box(
        'traf',
        full('tfhd', 0, 0x020000, u32(track.id)),
        full('tfdt', 1, 0, u64(Math.max(0, Math.round(baseTime)))),
        full('trun', 0, flags, u32(samples.length), u32(dataOffset), ...entries),
      ),
    );
  const moofSize = build(0).length;
  const moof = build(moofSize + 8);
  const payload = concat(samples.map((s) => s.data));
  return concat([moof, u32(payload.length + 8), enc.encode('mdat'), payload]);
}
