import { createHash } from 'node:crypto';
import { Transform } from 'node:stream';
import { mkdtempSync, readdirSync, lstatSync, rmSync } from 'node:fs';
import { finished } from 'node:stream/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GuardrailError } from './s3.mjs';
import { openMember, readEntry, streamMember } from './zip.mjs';
import { extractArchiveMember } from './formats.mjs';

const maxArchiveInput = 32 * 1024 ** 2;

function tracked(input, expectedSize) {
  const hash = createHash('sha256');
  let size = 0;
  const output = input.pipe(new Transform({
    transform(chunk, encoding, callback) {
      size += chunk.length;
      if (size > expectedSize) return callback(new GuardrailError('source_size_mismatch'));
      hash.update(chunk);
      callback(null, chunk);
    },
    flush(callback) {
      if (size !== expectedSize) return callback(new GuardrailError('source_size_mismatch'));
      this.digest = hash.digest('hex');
      this.byteCount = size;
      callback();
    },
  }));
  input.once('error', error => output.destroy(error));
  output.once('error', () => input.destroy());
  return output;
}

async function readBounded(input, signal, limit = maxArchiveInput) {
  const chunks = [];
  let size = 0;
  try {
    for await (const chunk of input) {
      signal.throwIfAborted();
      size += chunk.length;
      if (size > limit) { input.destroy?.(); throw new GuardrailError('archive_input_limit'); }
      chunks.push(chunk);
    }
  } finally { input.destroy?.(); }
  return Buffer.concat(chunks, size);
}

export function cleanupStaleMigrationScratch() {
  for (const name of readdirSync(tmpdir())) {
    const match = /^storage-migration-run-(\d+)-[A-Za-z0-9]{6}$/.exec(name);
    if (!match || Number(match[1]) === process.pid) continue;
    const path = join(tmpdir(), name);
    try {
      const info = lstatSync(path);
      if (!info.isDirectory() || (info.mode & 0o077) || info.uid !== process.getuid?.()) continue;
      try { process.kill(Number(match[1]), 0); continue; }
      catch (error) { if (error.code !== 'ESRCH') continue; }
      rmSync(path, { recursive:true, force:true });
    } catch {}
  }
}

function sourceAdapter({ mission, bucket, scope, scratchRoot }) {
  function findSource(rootId, ref) {
    let zipIndex = 0, formatIndex = 0;
    for (let page = 0; page < mission.state.pages; page++) for (const root of mission.logicalPage(page)) {
      if (root.type === 'archive') {
        const report = formatIndex < (mission.state.formats?.done ?? 0) ? mission.evidence('formats', formatIndex) : null;
        formatIndex++;
        if (root.id === rootId) return { root, formatReport:report, formatDepth:0 };
      } else if (root.type === 'zip') {
        const report = zipIndex < (mission.state.zip?.done ?? 0) ? mission.evidence('zip', zipIndex) : null;
        zipIndex++;
        if (root.id === rootId && ref?.[1] === null) return { root, zipReport:report };
        if (report) for (const [index, entry] of report.entries.entries()) if (entry.issue === 'unsupported_archive') {
          const extra = formatIndex < (mission.state.formats?.done ?? 0) ? mission.evidence('formats', formatIndex) : null;
          formatIndex++;
          if (root.id === rootId && ref?.[0] === index && Number.isSafeInteger(ref?.[1]))
            return { root, zipReport:report, zipContainerIndex:index, formatReport:extra,
              formatDepth:extra?.depth ?? 0 };
        }
      }
    }
    throw new GuardrailError('source_reference_unavailable');
  }
  const streamFor = async (item, signal) => {
    const found = findSource(item.sourceObjectId, item.entryReference);
    const { root } = found;
    if (root.source.key !== item.source.key || root.source.size !== item.source.size ||
        root.source.etag !== item.source.etag || !root.source.etag || !root.source.key.startsWith(scope.prefix))
      throw new GuardrailError('source_identity_changed');
    if (item.operation === 'copy_standalone') return { stream:await bucket.stream(root.source, signal), cleanup:() => {} };
    if (item.operation !== 'extract_archive_member') throw new GuardrailError('archive_operation_invalid');

    if (root.type === 'zip' && found.zipReport && item.entryReference?.length === 2 && item.entryReference[1] === null) {
      const budget = { expanded:128 * 1024 ** 2 };
      const member = await openMember(found.zipReport.entries, item.entryReference[0],
        (start, length) => bucket.range(root.source, start, length, signal), signal, budget);
      if (!item.originalPath.endsWith('/' + member.entry.path) || member.entry.size !== item.expandedSize)
        throw new GuardrailError('archive_entry_changed');
      return { stream:streamMember(member, signal), cleanup:() => {} };
    }

    let archiveBytes, name, depth, targetIndex;
    if (root.type === 'archive' && item.entryReference?.length === 2 && item.entryReference[0] === null &&
        Number.isSafeInteger(item.entryReference[1]) && found.formatReport?.root === root.id) {
      archiveBytes = await readBounded(await bucket.stream(root.source, signal), signal);
      name = root.path;
      depth = found.formatDepth;
      targetIndex = item.entryReference[1];
    } else if (root.type === 'zip' && found.zipReport && found.formatReport &&
        item.entryReference?.length === 2 && Number.isSafeInteger(item.entryReference[0]) &&
        Number.isSafeInteger(item.entryReference[1]) && found.formatReport.root === root.id &&
        found.formatReport.index === item.entryReference[0]) {
      const budget = { expanded:128 * 1024 ** 2 };
      const container = await openMember(found.zipReport.entries, found.zipContainerIndex,
        (start, length) => bucket.range(root.source, start, length, signal), signal, budget);
      archiveBytes = await readEntry({ ...container.entry, issue:undefined }, container.entry.directoryOffset,
        container.read, budget);
      name = container.entry.path;
      depth = container.depth;
      targetIndex = item.entryReference[1];
    } else throw new GuardrailError('archive_reference_invalid');

    const selected = found.formatReport.entries?.[targetIndex];
    if (!selected || selected.folder || selected.container || selected.size !== item.expandedSize ||
        !item.originalPath.endsWith('/' + selected.path)) throw new GuardrailError('archive_entry_changed');
    const extracted = await extractArchiveMember(archiveBytes, name, depth, targetIndex, signal, scratchRoot);
    if (extracted.size !== item.expandedSize) { extracted.cleanup(); throw new GuardrailError('archive_entry_changed'); }
    return extracted;
  };
  return {
    async hash(item, signal) {
      const extracted = await streamFor(item, signal);
      const body = tracked(extracted.stream, item.expandedSize);
      try {
        for await (const _ of body) signal.throwIfAborted();
        return { size:body.byteCount, sha256:body.digest };
      } finally { extracted.cleanup(); }
    },
    async transfer(item, signal, put) {
      const extracted = await streamFor(item, signal);
      const body = tracked(extracted.stream, item.expandedSize);
      try {
        await put(body);
        await finished(body);
        return { size:body.byteCount, sha256:body.digest };
      } catch (error) {
        body.destroy();
        throw error;
      } finally { extracted.cleanup(); }
    },
  };
}

export function createMigrationAdapters({ mission, bucket, destination, scope }) {
  const scratchRoot = mkdtempSync(join(tmpdir(), `storage-migration-run-${process.pid}-`), { mode:0o700 });
  return { source:sourceAdapter({ mission, bucket, scope, scratchRoot }), destination,
    close() { rmSync(scratchRoot,{recursive:true,force:true}); } };
}
