// Patches tdweb's worker so long videos can stream on a TV without running out of memory.
//
// 1. Files that TDLib downloads live in Emscripten's in-memory file system. Writing a part at offset X of a
//    file grows its buffer to X bytes, so seeking into the middle of a 2 GB movie would allocate 1 GB.
//    installSparseFiles() stores downloaded files in 256 KB blocks instead, so only the parts that were
//    actually downloaded take memory.
// 2. tdweb copies every completed download into IndexedDB and keeps a second copy in memory. That is right
//    for thumbnails but not for videos: files over KEEP_IN_IDB_MAX stay only in the block store until the
//    app deletes them.
//
// Usage: node patch-tdweb.js <path to tdweb/src/worker.js>
const fs = require('fs');

const file = process.argv[2];
let src = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');

function replaceOnce(from, to) {
  if (!src.includes(from)) {
    console.error('tdweb patch: pattern not found:\n' + from);
    process.exit(1);
  }
  src = src.replace(from, to);
}

replaceOnce(
  '      ifs.FS.mkdir(root);\n',
  '      ifs.FS.mkdir(root);\n      installSparseFiles(ifs.FS, root);\n'
);

replaceOnce(
  '    if (file.local.is_downloading_completed) {\n      file = this.saveFile(pid, file);',
  '    if (\n      file.local.is_downloading_completed &&\n      (file.size || file.expected_size || 0) <= KEEP_IN_IDB_MAX\n    ) {\n      file = this.saveFile(pid, file);'
);

// 3. A request that frees the already-played start of a big download (teletvTrim), so memory stays
//    bounded while a long movie plays. TDLib still counts those parts as downloaded, so the app restarts
//    the download (deleteFile) if the user seeks back into a trimmed range.
replaceOnce(
  "    if (query['@type'] === 'readFilePart') {\n      this.readFilePart(query);\n      return;\n    }\n",
  "    if (query['@type'] === 'teletvTrim') {\n      this.teletvTrim(query);\n      return;\n    }\n    if (query['@type'] === 'readFilePart') {\n      this.readFilePart(query);\n      return;\n    }\n"
);

src += `
TdClient.prototype.teletvTrim = function(query) {
  let freed = 0;
  try {
    const node = this.FS.lookupPath(query.path).node;
    if (node && node.sparse) {
      const below = Math.floor(query.before / SPARSE_BLOCK);
      for (const index of Array.from(node.sparse.keys())) {
        if (index < below) {
          node.sparse.delete(index);
          freed++;
        }
      }
    }
  } catch (e) {
    log.info('teletvTrim failed', e);
  }
  this.callback({ '@type': 'ok', '@extra': query['@extra'], freed_blocks: freed });
};
`;

src += `

// ---- TeleTV: sparse storage for downloaded files ----
const KEEP_IN_IDB_MAX = 32 * 1024 * 1024;
const SPARSE_BLOCK = 256 * 1024;

function sparseWrite(node, buffer, offset, length, position) {
  let done = 0;
  while (done < length) {
    const pos = position + done;
    const index = Math.floor(pos / SPARSE_BLOCK);
    const inBlock = pos % SPARSE_BLOCK;
    const n = Math.min(SPARSE_BLOCK - inBlock, length - done);
    let block = node.sparse.get(index);
    if (!block) {
      block = new Uint8Array(SPARSE_BLOCK);
      node.sparse.set(index, block);
    }
    block.set(buffer.subarray(offset + done, offset + done + n), inBlock);
    done += n;
  }
  node.usedBytes = Math.max(node.usedBytes || 0, position + length);
  return length;
}

function sparseRead(node, buffer, offset, length, position) {
  const size = node.usedBytes || 0;
  if (position >= size) {
    return 0;
  }
  const total = Math.min(length, size - position);
  let done = 0;
  while (done < total) {
    const pos = position + done;
    const index = Math.floor(pos / SPARSE_BLOCK);
    const inBlock = pos % SPARSE_BLOCK;
    const n = Math.min(SPARSE_BLOCK - inBlock, total - done);
    const block = node.sparse.get(index);
    if (block) {
      buffer.set(block.subarray(inBlock, inBlock + n), offset + done);
    } else {
      buffer.fill(0, offset + done, offset + done + n);
    }
    done += n;
  }
  return total;
}

function sparseResize(node, newSize) {
  const keep = Math.ceil(newSize / SPARSE_BLOCK);
  for (const index of Array.from(node.sparse.keys())) {
    if (index >= keep) {
      node.sparse.delete(index);
    }
  }
  if (newSize % SPARSE_BLOCK !== 0) {
    const last = node.sparse.get(keep - 1);
    if (last) {
      last.fill(0, newSize % SPARSE_BLOCK);
    }
  }
  node.usedBytes = newSize;
}

function installSparseFiles(FS, root) {
  try {
    const MEMFS = FS.filesystems.MEMFS;
    if (!MEMFS || !MEMFS.ops_table || MEMFS.teletvSparse) {
      return;
    }
    MEMFS.teletvSparse = true;
    const ops = MEMFS.ops_table.file.stream;
    const originalRead = ops.read;
    const originalWrite = ops.write;
    const originalAllocate = ops.allocate;
    const originalResize = MEMFS.resizeFileStorage;
    const originalExpand = MEMFS.expandFileStorage;
    const prefix = root + '/';

    const isSparseFile = node => {
      if (node.sparse) {
        return true;
      }
      let path;
      try {
        path = FS.getPath(node);
      } catch (e) {
        return false;
      }
      if (!path.startsWith(prefix)) {
        return false;
      }
      const used = node.usedBytes || 0;
      const old = node.contents;
      node.sparse = new Map();
      node.usedBytes = 0;
      if (used > 0 && old) {
        const bytes = old.subarray ? old.subarray(0, used) : Uint8Array.from(old.slice(0, used));
        sparseWrite(node, bytes, 0, used, 0);
      }
      node.usedBytes = used;
      node.contents = new Uint8Array(0);
      return true;
    };

    ops.read = function(stream, buffer, offset, length, position) {
      if (isSparseFile(stream.node)) {
        return sparseRead(stream.node, buffer, offset, length, position);
      }
      return originalRead.apply(this, arguments);
    };
    ops.write = function(stream, buffer, offset, length, position) {
      if (length > 0 && isSparseFile(stream.node)) {
        stream.node.timestamp = Date.now();
        return sparseWrite(stream.node, buffer, offset, length, position);
      }
      return originalWrite.apply(this, arguments);
    };
    if (originalAllocate) {
      ops.allocate = function(stream, offset, length) {
        if (isSparseFile(stream.node)) {
          stream.node.usedBytes = Math.max(stream.node.usedBytes || 0, offset + length);
          return;
        }
        return originalAllocate.apply(this, arguments);
      };
    }
    MEMFS.resizeFileStorage = function(node, newSize) {
      if (node.sparse) {
        sparseResize(node, newSize);
        return;
      }
      return originalResize.apply(this, arguments);
    };
    MEMFS.expandFileStorage = function(node, newCapacity) {
      if (node.sparse) {
        return;
      }
      return originalExpand.apply(this, arguments);
    };
    log.info('TeleTV sparse file storage installed for ' + root);
  } catch (e) {
    log.error('TeleTV sparse file storage failed', e);
  }
}
`;

fs.writeFileSync(file, src);
console.log('tdweb patched');
