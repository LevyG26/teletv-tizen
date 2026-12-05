// Gives TDLib's WebAssembly memory its working size right after it starts, so it never has to grow later.
//
// On the owner's TV (Tizen 9, Chromium 120, 32-bit ARM) TDLib crashed after ~30 minutes of use with faults that
// can't come from the data ("memory access out of bounds", a CRC check failing on two equal values). Memory grows
// from 16 MB in steps while the app runs; growing it once at startup avoids running compiled code across growths.
//
// Runs at deploy time on the emscripten glue (<n>.<hash>.worker.js) unzipped into the site.
// Usage: node patch-tdweb-memory.js <site dir> [megabytes]
const fs = require('fs');
const path = require('path');

const dir = process.argv[2];
const mb = Number(process.argv[3] || 128);
const anchor = /(wasmMemory=Module\["asm"\]\["\w+"\];)(updateGlobalBufferAndViews\(wasmMemory\.buffer\))/;
const grow =
  'try{var teletvWant=' + mb * 1024 * 1024 + ',teletvHave=wasmMemory.buffer.byteLength;' +
  'if(teletvHave<teletvWant)wasmMemory.grow((teletvWant-teletvHave)/65536|0)}catch(e){}';

let patched = 0;
for (const name of fs.readdirSync(dir)) {
  if (!/\.worker\.js$/.test(name)) continue;
  const file = path.join(dir, name);
  const src = fs.readFileSync(file, 'utf8');
  if (!anchor.test(src)) continue;
  fs.writeFileSync(file, src.replace(anchor, '$1' + grow + '$2'));
  console.log('tdweb memory: ' + name + ' starts with ' + mb + ' MB');
  patched++;
}
if (!patched) {
  console.error('tdweb memory patch: emscripten glue not found');
  process.exit(1);
}
