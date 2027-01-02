import { execFile } from 'node:child_process';
import { createReadStream, existsSync, lstatSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hint } from './inventory.mjs';
import { GuardrailError, transientRead } from './s3.mjs';
import { openMember, readEntry, ZipIssue } from './zip.mjs';

const apple = '/Library/Developer/CommandLineTools/usr/bin/python3';
const python = process.platform === 'darwin' && existsSync(apple) ? apple : '/usr/bin/python3';
const helper = fileURLToPath(new URL('./archive_reader.py', import.meta.url));
const maxInput = 32 * 1024 ** 2;
const issues = new Set(['unsupported_solid_archive', 'missing_archive_volume', 'archive_checksum_failed',
  'archive_checksum_unavailable', 'archive_truncated', 'archive_name_encoding', 'unsupported_compression', 'unsupported_rar_version',
  'archive_open_failed', 'archive_header_failed', 'archive_payload_failed', 'archive_reader_failed', 'malformed_archive','encrypted','archive_integrity_or_format','directory_limit',
  'unsafe_path','depth_limit','archive_input_limit','expansion_limit','gzip_integrity_or_multiple_streams',
  'unsupported_archive','decoder_unavailable','possible_package','special_entry','invalid_size','archive_integrity_or_encoding']);

// Fail before paying for the first payload on hosts missing the decoder.
export function checkDecoder(signal) {
  return new Promise((resolve, reject) => {
    execFile(python, ['-I', '-B', helper, '--check'], {
      cwd: '/', env: { LANG: 'en_US.UTF-8' }, signal, timeout: 5000, maxBuffer: 65536,
    }, err => err ? reject(new GuardrailError('archive_decoder_unavailable')) : resolve());
  });
}

export async function decodeArchive(data, name, depth, signal, sensitive = () => false) {
  signal.throwIfAborted();
  if (data.length > maxInput) return { issue: 'archive_input_limit' };
  const raw = await new Promise((resolve, reject) => {
    const child = execFile(python, ['-I', '-B', helper], {
      cwd: '/', env: { LANG: 'en_US.UTF-8' }, signal, timeout: 30000, killSignal: 'SIGKILL', maxBuffer: 6 * 1024 ** 2,
    }, (err, stdout) => {
      clearInterval(watch);
      if (err) reject(new GuardrailError('archive_decoder_failed_or_limit'));
      else resolve(stdout);
    });
    // Darwin does not enforce RLIMIT_AS. Monitor resident memory separately.
    const watch = process.platform === 'darwin' ? setInterval(() => {
      if (!child.pid || child.exitCode !== null) return;
      execFile('/bin/ps', ['-o', 'rss=', '-p', String(child.pid)], { env: {}, timeout: 500 }, (err, rss) => {
        if (child.exitCode === null && (err || Number(rss) > 512 * 1024)) child.kill('SIGKILL');
      });
    }, 250) : undefined;
    child.stdin.on('error', () => {}); // Early decoder termination is handled above.
    child.stdin.write(JSON.stringify({ name, depth }) + '\n');
    child.stdin.end(data);
  });
  const result = JSON.parse(raw);
  if (issues.has(result.issue)) return result;
  if (!Array.isArray(result.entries) || result.entries.length > 10000) throw new GuardrailError('invalid_archive_result');
  for (const [i, row] of result.entries.entries()) {
    if (typeof row.path !== 'string' || sensitive(row.path) || /\p{C}/u.test(row.path)) return { issue: 'unsafe_metadata' };
    if (!Number.isSafeInteger(row.size) || row.size < 0 ||
        (row.parent !== null && !(Number.isInteger(row.parent) && row.parent >= 0 && row.parent < i)) ||
        (!row.folder && !row.container && !/^[a-f0-9]{64}$/.test(row.hash))) throw new GuardrailError('invalid_archive_result');
    row.type = hint({ key: row.path, size: row.size });
  }
  return result;
}

// Extract one already-reviewed logical leaf into an app-created private temp
// directory. The archive reader receives only the bounded bytes and an ordinal;
// it never receives a user-selected filesystem path.
export async function extractArchiveMember(data, name, depth, index, signal, scratchRoot) {
  if (!Buffer.isBuffer(data) || data.length > maxInput || !Number.isSafeInteger(index) || index < 0)
    throw new GuardrailError('archive_extract_limit');
  const privateRoot = scratchRoot ?? mkdtempSync(join(tmpdir(), 'storage-migration-'), { mode:0o700 });
  const ownsRoot = !scratchRoot;
  const rootInfo = lstatSync(privateRoot);
  if (!rootInfo.isDirectory() || (rootInfo.mode & 0o077) || rootInfo.uid !== process.getuid?.())
    throw new GuardrailError('archive_temp_scope_invalid');
  const dir = mkdtempSync(join(privateRoot, 'entry-'), { mode:0o700 });
  const output = join(dir, 'selected-entry');
  try {
    await new Promise((resolve, reject) => {
      const child = execFile(python, ['-I','-B',helper,'--extract',String(index),output], {
        cwd:'/', env:{LANG:'en_US.UTF-8'}, signal, timeout:30000, killSignal:'SIGKILL', maxBuffer:65536,
      }, error => { clearInterval(watch); error ? reject(error) : resolve(); });
      const watch = process.platform === 'darwin' ? setInterval(() => {
        if (!child.pid || child.exitCode !== null) return;
        execFile('/bin/ps',['-o','rss=','-p',String(child.pid)],{env:{},timeout:500},(error,rss)=>{
          if (child.exitCode === null && (error || Number(rss) > 512 * 1024)) child.kill('SIGKILL');
        });
      },250) : undefined;
      child.stdin.on('error',()=>{});
      child.stdin.write(JSON.stringify({name,depth})+'\n');
      child.stdin.end(data);
    });
    const info = statSync(output);
    if (!info.isFile() || info.size > maxInput) throw new GuardrailError('archive_extract_limit');
    return { size:info.size, stream:createReadStream(output), cleanup:() => {
      rmSync(dir,{recursive:true,force:true});
      if (ownsRoot) rmSync(privateRoot,{recursive:true,force:true});
    } };
  } catch {
    rmSync(dir,{recursive:true,force:true});
    if (ownsRoot) rmSync(privateRoot,{recursive:true,force:true});
    throw new GuardrailError(signal.aborted ? 'request_cancelled' : 'archive_extract_failed_or_limit');
  }
}

export function* sources(mission) {
  let zip = 0;
  for (let p = 0; p < mission.state.pages; p++) {
    for (const root of mission.logicalPage(p)) {
      const index = root.type === 'zip' ? zip++ : -1;
      const report = index >= 0 && index < (mission.state.zip?.done ?? 0) ? mission.evidence('zip', index) : undefined;
      if (report && report.root !== root.id) throw new GuardrailError('invalid_checkpoint');
      yield { root, report };
    }
  }
}

export function* additional(mission) {
  for (const { root, report } of sources(mission)) {
    if (root.type === 'archive') yield { root, index: null };
    if (report) for (const [index, entry] of report.entries.entries())
      if (entry.issue === 'unsupported_archive') yield { root, index, report };
  }
}

export async function inspectAdditional(item, read, signal, sensitive) {
  const { root, index, report } = item;
  let name = root.path, depth = 0, data;
  try {
    if (report) {
      const budget = { expanded: 128 * 1024 ** 2 };
      const member = await openMember(report.entries, index, read, signal, budget);
      depth = member.depth;
      name = member.entry.path;
      data = await readEntry({ ...member.entry, issue: undefined }, member.entry.directoryOffset, member.read, budget);
    } else {
      if (!root.source.size || root.source.size > maxInput) return { issue: 'archive_input_limit' };
      data = await read(0, root.source.size);
    }
    return { ...await decodeArchive(data, name, depth, signal, sensitive), depth };
  } catch (err) {
    if (transientRead(err)) return { issue: transientRead(err) };
    if (err instanceof ZipIssue) return { issue: err.message };
    if (err?.$metadata?.httpStatusCode === 403) return { issue: 'access_denied' };
    throw err;
  }
}
