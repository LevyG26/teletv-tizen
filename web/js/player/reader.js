// Reads a Telegram file while TDLib downloads it, keeping memory bounded on the TV.
//
// TDLib downloads AHEAD bytes from the current read position. Parts already played are freed with the
// teletvTrim request (added by our tdweb patch). Seeking back into a freed range restarts the download.
import { Td, TdError } from '../td.js';

const AHEAD = 48 * 1024 * 1024;
const BEHIND = 24 * 1024 * 1024;
const TRIM_MIN_FILE = 64 * 1024 * 1024;

export class TdFileReader {
  constructor(fileId, size) {
    this.fileId = fileId;
    this.size = size;
    this.requestedFrom = -1;
    this.trimmedBelow = 0;
    this.closed = false;
  }

  close() {
    this.closed = true;
  }

  async request(offset) {
    this.requestedFrom = offset;
    const file = await Td.send({
      '@type': 'downloadFile',
      file_id: this.fileId,
      priority: 32,
      offset,
      limit: AHEAD,
      synchronous: false,
    });
    if (file && file.size > 0) this.size = file.size;
  }

  async restart(offset) {
    await Td.deleteFile(this.fileId);
    this.trimmedBelow = 0;
    await this.request(offset);
  }

  async downloadedFrom(offset) {
    const r = await Td.send({ '@type': 'getFileDownloadedPrefixSize', file_id: this.fileId, offset });
    return r.size != null ? r.size : r.count || 0;
  }

  /** Waits until [offset, offset + length) is downloaded. */
  async ensure(offset, length) {
    if (offset < this.trimmedBelow) await this.restart(offset);
    else if (this.requestedFrom < 0 || offset < this.requestedFrom || offset >= this.requestedFrom + AHEAD / 2) await this.request(offset);
    for (;;) {
      if (this.closed) throw new TdError(499, 'closed');
      if ((await this.downloadedFrom(offset)) >= length) return;
      const file = Td.files.get(this.fileId);
      if (file && !file.local.is_downloading_active && !file.local.is_downloading_completed) {
        // The download stopped (network error, or another request replaced it): ask again.
        await this.request(offset);
      }
      try {
        await Td.waitFile(this.fileId, () => true, 400);
      } catch (e) {
        // Timeout: check again.
      }
    }
  }

  /** Returns the bytes [offset, offset + length) as an ArrayBuffer. */
  async read(offset, length) {
    const count = Math.min(length, this.size - offset);
    if (count <= 0) return new ArrayBuffer(0);
    await this.ensure(offset, count);
    const part = await Td.send({ '@type': 'readFilePart', file_id: this.fileId, offset, count });
    const data = part.data;
    const buffer = data instanceof Blob ? await data.arrayBuffer() : data.buffer || data;
    this.trim(offset);
    return buffer;
  }

  /** Frees what lies more than BEHIND before the read position. */
  trim(position) {
    if (this.size < TRIM_MIN_FILE) return;
    const before = position - BEHIND;
    if (before - this.trimmedBelow < 8 * 1024 * 1024) return;
    const file = Td.files.get(this.fileId);
    const path = file && file.local && file.local.path;
    if (!path) return;
    this.trimmedBelow = before;
    Td.fire({ '@type': 'teletvTrim', path, before });
  }
}
