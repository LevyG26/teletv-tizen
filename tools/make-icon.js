// Draws the TeleTV icon (blue circle with a white play mark on navy) as a PNG, without dependencies.
// Usage: node make-icon.js <out.png> [size]
const fs = require('fs');
const zlib = require('zlib');

const out = process.argv[2];
const size = Number(process.argv[3] || 512);
const px = Buffer.alloc(size * size * 4);
const navy = [0x17, 0x21, 0x2b];
const blue = [0x2a, 0xab, 0xee];
const white = [0xf1, 0xf5, 0xf9];

function inPlay(x, y) {
  // Triangle pointing right, centered slightly right of the middle.
  const c = size / 2;
  const h = size * 0.2;
  const left = c - h * 0.75;
  const right = c + h * 1.0;
  if (x < left || x > right) return false;
  const t = (x - left) / (right - left);
  return Math.abs(y - c) <= h * (1 - t);
}

const SS = 4; // supersampling for smooth edges
for (let y = 0; y < size; y++) {
  for (let x = 0; x < size; x++) {
    let r = 0, g = 0, b = 0;
    for (let sy = 0; sy < SS; sy++) {
      for (let sx = 0; sx < SS; sx++) {
        const fx = x + (sx + 0.5) / SS;
        const fy = y + (sy + 0.5) / SS;
        const d = Math.hypot(fx - size / 2, fy - size / 2);
        let col = navy;
        if (d <= size * 0.36) col = inPlay(fx, fy) ? white : blue;
        r += col[0]; g += col[1]; b += col[2];
      }
    }
    const i = (y * size + x) * 4;
    px[i] = r / (SS * SS); px[i + 1] = g / (SS * SS); px[i + 2] = b / (SS * SS); px[i + 3] = 255;
  }
}

const raw = Buffer.alloc((size * 4 + 1) * size);
for (let y = 0; y < size; y++) px.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
fs.writeFileSync(out, Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
]));
console.log('wrote', out);
