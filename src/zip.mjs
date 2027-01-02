// Random-access ZIP reader. Entry paths are metadata only, never local paths.
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { createInflateRaw, inflateRaw } from 'node:zlib';
import { promisify } from 'node:util';
import { hint } from './inventory.mjs';

const inflate = promisify(inflateRaw);
const MiB = 1024 * 1024;
const maxEntry = 32 * MiB;
export class ZipIssue extends Error {}
function requireZip(ok, reason = 'malformed_zip') {
  if (!ok) throw new ZipIssue(reason);
}
function u64(b, p) {
  requireZip(p + 8 <= b.length);
  const n = Number(b.readBigUInt64LE(p));
  requireZip(Number.isSafeInteger(n), 'unsupported_size');
  return n;
}
const table = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  return n;
});
function crc32(data) {
  let crc = -1;
  for (const byte of data) crc = table[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ -1) >>> 0;
}

async function directory(size, read, budget) {
  requireZip(size >= 22);
  // Most directories end in a short, comment-free footer. Fetch more only
  // when the comment can have pushed the footer outside the first range.
  let length = Math.min(size, 4096);
  let tail = await read(size - length, length);
  let p = length - 22;
  for (;;) {
    while (p >= 0 && (tail.readUInt32LE(p) !== 0x06054b50 || p + 22 + tail.readUInt16LE(p + 20) !== length)) p--;
    if (p >= 0) break;
    const larger = Math.min(size, 65557);
    requireZip(larger > length, 'missing_zip_directory');
    tail = Buffer.concat([await read(size - larger, larger - length), tail]);
    p = larger - length - 1;
    length = larger;
  }
  const fetch = (offset, n) => offset >= size - length
    ? tail.subarray(offset - (size - length), offset - (size - length) + n) : read(offset, n);
  let end = size - length + p;
  requireZip(tail.readUInt32LE(p + 4) === 0 && tail.readUInt16LE(p + 8) === tail.readUInt16LE(p + 10), 'multi_disk');
  let count = tail.readUInt16LE(p + 10), bytes = tail.readUInt32LE(p + 12), start = tail.readUInt32LE(p + 16);
  if (count === 65535 || bytes === 0xffffffff || start === 0xffffffff ||
      (p >= 20 && tail.readUInt32LE(p - 20) === 0x07064b50)) {
    requireZip(end >= 76);
    const loc = await fetch(end - 20, 20);
    requireZip(loc.readUInt32LE() === 0x07064b50);
    requireZip(!loc.readUInt32LE(4) && loc.readUInt32LE(16) === 1, 'multi_disk');
    const offset = u64(loc, 8);
    requireZip(offset <= end - 76);
    const record = await fetch(offset, 56);
    requireZip(record.readUInt32LE() === 0x06064b50 && u64(record, 4) === end - 32 - offset);
    requireZip(!record.readUInt32LE(16) && !record.readUInt32LE(20) && u64(record, 24) === u64(record, 32), 'multi_disk');
    count = u64(record, 32);
    bytes = u64(record, 40);
    start = u64(record, 48);
    end = offset;
  }
  requireZip(bytes <= budget.directory && count <= budget.entries, 'directory_limit');
  requireZip(start === end - bytes && count * 46 <= bytes);
  budget.entries -= count;
  budget.directory -= bytes;
  const data = await fetch(start, bytes);
  return { data, count, start, fetch };
}

function parseEntry(b, p, start) {
  requireZip(p + 46 <= b.length && b.readUInt32LE(p) === 0x02014b50);
  const flags = b.readUInt16LE(p + 8), method = b.readUInt16LE(p + 10);
  const crc = b.readUInt32LE(p + 16);
  let compressed = b.readUInt32LE(p + 20), size = b.readUInt32LE(p + 24), offset = b.readUInt32LE(p + 42);
  const nameSize = b.readUInt16LE(p + 28), extra = p + 46 + nameSize;
  const end = extra + b.readUInt16LE(p + 30), next = end + b.readUInt16LE(p + 32);
  requireZip(next <= b.length && nameSize && nameSize <= 1024, 'invalid_entry_name');
  requireZip(!b.readUInt16LE(p + 34), 'multi_disk');
  let special = false, zip64 = false;
  for (let i = extra; i < end;) {
    requireZip(i + 4 <= end);
    const tag = b.readUInt16LE(i), stop = i + 4 + b.readUInt16LE(i + 2);
    requireZip(stop <= end);
    if (tag === 1) {
      requireZip(!zip64);
      zip64 = true;
      const values = b.subarray(i + 4, stop);
      let at = 0;
      if (size === 0xffffffff) { size = u64(values, at); at += 8; }
      if (compressed === 0xffffffff) { compressed = u64(values, at); at += 8; }
      if (offset === 0xffffffff) offset = u64(values, at);
    }
    if (tag === 0x756e || (tag === 0x000d && stop - i > 16)) special = true;
    i = stop;
  }
  requireZip(zip64 || ![size, compressed, offset].includes(0xffffffff));
  requireZip(offset <= start - 30 - compressed);
  const raw = b.subarray(p + 46, extra);
  let path;
  try { path = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw); }
  catch { throw new ZipIssue('unsupported_name_encoding'); }
  const mode = b.readUInt16LE(p + 40) & 0xf000;
  const folder = path.endsWith('/');
  const parts = (folder ? path.slice(0, -1) : path).split('/');
  let issue;
  if (/[\\:\p{C}]/u.test(path) || parts.some(s => !s || s === '..' || s === '.')) issue = 'unsafe_path';
  else if (special || (mode && mode !== (folder ? 0x4000 : 0x8000)) || (folder && size)) issue = 'special_entry';
  else if (flags & 0x2041) issue = 'encrypted';
  else if ((flags & ~0x80e) || ![0, 8].includes(method)) issue = 'unsupported_method';
  else if (method === 0 && compressed !== size) issue = 'invalid_size';
  else if (size > compressed * 200) issue = 'ratio_limit';
  const type = folder ? 'marker' : hint({ key: path, size });
  return { entry: { path, type, size, compressed, offset, flags, method, crc,
    dosTimestamp: b.readUInt32LE(p + 12), issue }, next };
}

// Only selected payloads are read. Count failed attempts against the expansion budget too.
export async function readEntry(entry, start, read, budget) {
  const { method, size, compressed, crc } = entry;
  requireZip(!entry.issue && entry.type !== 'marker', entry.issue || 'directory_entry');
  requireZip(size <= maxEntry && compressed <= maxEntry && size <= budget.expanded, 'expansion_limit');
  budget.expanded -= size;
  const pos = await dataStart(entry, start, read);
  return decode(pos, compressed, method, size, crc, read);
}

async function dataStart(entry, start, read) {
  const { path, offset, flags, method, size, compressed, crc } = entry;
  const header = await read(offset, 30);
  requireZip(header.readUInt32LE() === 0x04034b50 && header.readUInt16LE(6) === flags &&
    header.readUInt16LE(8) === method, 'local_header_mismatch');
  const n = header.readUInt16LE(26), pos = offset + 30 + n + header.readUInt16LE(28);
  requireZip(n === Buffer.byteLength(path) && pos <= start - compressed);
  requireZip((await read(offset + 30, n)).equals(Buffer.from(path)), 'local_header_mismatch');
  if (!(flags & 8)) {
    requireZip(header.readUInt32LE(14) === crc && [compressed, 0xffffffff].includes(header.readUInt32LE(18)) &&
      [size, 0xffffffff].includes(header.readUInt32LE(22)), 'local_header_mismatch');
  }
  return pos;
}

async function decode(pos, compressed, method, size, crc, read) {
  const data = compressed ? await read(pos, compressed) : Buffer.alloc(0);
  let payload = data;
  if (method === 8) {
    try {
      const result = await inflate(data, { maxOutputLength: Math.max(1, size), info: true });
      if (result.engine.bytesWritten !== compressed) throw new ZipIssue('invalid_deflate');
      payload = result.buffer;
    }
    catch { throw new ZipIssue('invalid_deflate'); }
  }
  requireZip(payload.length === size && crc32(payload) === crc, 'integrity_failure');
  return payload;
}

export async function inspectZip(root, read, signal, sensitive = () => false) {
  const entries = [], issues = {};
  const budget = { directory: 8 * MiB, entries: 10000, expanded: 128 * MiB, names: 4 * MiB };
  const summary = { files: 0, folders: 0, nested: 0, bytes: 0, types: {}, issues };
  function problem(reason) { issues[reason] = (issues[reason] ?? 0) + 1; }
  async function visit(size, range, parent, depth) {
    signal.throwIfAborted();
    requireZip(depth <= 4, 'depth_limit');
    const { data, count, start, fetch } = await directory(size, range, budget);
    const rows = [];
    let p = 0;
    for (let i = 0; i < count; i++) {
      const { entry, next } = parseEntry(data, p, start);
      p = next;
      requireZip(!sensitive(entry.path), 'sensitive_metadata');
      budget.names -= Buffer.byteLength(JSON.stringify(entry.path));
      requireZip(budget.names >= 0, 'directory_limit');
      rows.push(entry);
    }
    requireZip(p === data.length);
    requireZip(!rows.some(e => /^(\[Content_Types\]\.xml|mimetype|META-INF\/MANIFEST\.MF|AndroidManifest\.xml|Payload\/[^/]+\.app\/)/i.test(e.path)), 'possible_package');
    for (const e of rows) {
      signal.throwIfAborted();
      const index = entries.length;
      entries.push({ ...e, parent, directoryOffset: start });
      const item = entries[index];
      if (e.issue) { problem(e.issue); continue; }
      if (e.type === 'marker') { summary.folders++; continue; }
      if (e.type === 'archive') {
        item.issue = 'unsupported_archive';
        problem(item.issue);
      } else if (e.type === 'zip') {
        summary.nested++;
        try {
          requireZip(depth < 4, 'depth_limit');
          const bytes = await readEntry(e, start, fetch, budget);
          item.integrity = 'crc_checked';
          await visit(bytes.length, async (offset, n) => bytes.subarray(offset, offset + n), index, depth + 1);
        } catch (err) {
          if (!(err instanceof ZipIssue)) throw err;
          item.issue = err.message;
          problem(item.issue);
        }
      } else {
        requireZip(Number.isSafeInteger(summary.bytes + e.size), 'size_limit');
        summary.files++;
        summary.bytes += e.size;
        summary.types[e.type] = (summary.types[e.type] ?? 0) + 1;
        item.integrity = 'unread';
      }
    }
  }
  try { await visit(root.source.size, read, null, 0); }
  catch (err) {
    if (!(err instanceof ZipIssue)) throw err;
    problem(err.message);
  }
  return { root: root.id, entries, summary };
}

// Reopen only the necessary ancestor chain from a private directory report.
export async function openMember(entries, index, read, signal, budget) {
  const parents = [];
  let current = entries[index];
  requireZip(current && (!current.issue || current.issue === 'unsupported_archive'));
  while (current.parent !== null) {
    current = entries[current.parent];
    requireZip(current?.integrity === 'crc_checked' && parents.length < 4);
    parents.unshift(current);
  }
  const depth = parents.length + 1;
  // Consecutive members of one nested ZIP share the same verified buffer.
  if (parents.length && budget.parent === parents.at(-1)) {
    read = budget.reader;
    parents.length = 0;
  }
  for (const parent of parents) {
    signal.throwIfAborted();
    const bytes = await readEntry(parent, parent.directoryOffset, read, budget);
    read = async (start, length) => bytes.subarray(start, start + length);
    budget.parent = parent;
    budget.reader = read;
  }
  const entry = entries[index];
  return { entry, read, depth };
}

export async function hashMember({ entry, read }, signal, progress) {
  const start = await dataStart(entry, entry.directoryOffset, read);
  requireZip(!entry.issue && [0, 8].includes(entry.method) && entry.size <= 200 * entry.compressed);
  async function* chunks() {
    for (let pos = 0; pos < entry.compressed; pos += 4 * MiB) {
      signal.throwIfAborted();
      yield await read(start + pos, Math.min(4 * MiB, entry.compressed - pos));
    }
  }
  const input = Readable.from(chunks(), { highWaterMark: 1 });
  const stream = entry.method ? createInflateRaw() : input;
  if (stream !== input) input.on('error', error => stream.destroy(error)).pipe(stream);
  const hash = createHash('sha256');
  let size = 0, crc = -1;
  try {
    for await (const chunk of stream) {
      signal.throwIfAborted();
      size += chunk.length;
      requireZip(size <= entry.size, 'invalid_size');
      for (const byte of chunk) crc = table[(crc ^ byte) & 255] ^ (crc >>> 8);
      hash.update(chunk);
      progress(size);
    }
    requireZip(!entry.method || stream.bytesWritten === entry.compressed, 'invalid_deflate');
    requireZip(size === entry.size && ((crc ^ -1) >>> 0) === entry.crc, 'integrity_failure');
    return hash.digest('hex');
  } catch (error) {
    if (error.code?.startsWith('Z_')) throw new ZipIssue('invalid_deflate');
    throw error;
  } finally { input.destroy(); stream.destroy(); }
}

// Stream an approved leaf member with the same size, compression and CRC checks
// as hashMember. Ancestor ZIPs are reopened through openMember and remain bounded
// by the saved inspection budget.
export function streamMember({ entry, read }, signal) {
  return Readable.from((async function* () {
    const start = await dataStart(entry, entry.directoryOffset, read);
    requireZip(!entry.issue && [0, 8].includes(entry.method) && entry.size <= 200 * entry.compressed,
      'archive_entry_not_extractable');
    async function* compressedChunks() {
      for (let pos = 0; pos < entry.compressed; pos += 4 * MiB) {
        signal.throwIfAborted();
        yield await read(start + pos, Math.min(4 * MiB, entry.compressed - pos));
      }
    }
    const input = Readable.from(compressedChunks(), { highWaterMark: 1 });
    const output = entry.method ? input.pipe(createInflateRaw()) : input;
    let size = 0, crc = -1;
    try {
      for await (const chunk of output) {
        signal.throwIfAborted();
        size += chunk.length;
        requireZip(size <= entry.size, 'invalid_size');
        for (const byte of chunk) crc = table[(crc ^ byte) & 255] ^ (crc >>> 8);
        yield chunk;
      }
      requireZip(!entry.method || output.bytesWritten === entry.compressed, 'invalid_deflate');
      requireZip(size === entry.size && ((crc ^ -1) >>> 0) === entry.crc, 'integrity_failure');
    } catch (error) {
      if (error.code?.startsWith('Z_')) throw new ZipIssue('invalid_deflate');
      throw error;
    } finally { input.destroy(); output.destroy(); }
  })(), { highWaterMark: 1 });
}
