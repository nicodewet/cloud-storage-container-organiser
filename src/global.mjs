import { createHash } from 'node:crypto';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { sources } from './formats.mjs';
import { hashMember, openMember, ZipIssue } from './zip.mjs';
import { GuardrailError, transientRead } from './s3.mjs';
import { clean } from './analysis.mjs';

const identity = ref => createHash('sha256').update(JSON.stringify(ref)).digest('hex');
function chain(entries, i) {
  const result = [];
  while (i !== null) {
    if (!entries[i] || result.length > 5) throw new GuardrailError('invalid_checkpoint');
    result.unshift(entries[i].path);
    i = entries[i].parent;
  }
  return result;
}

// Ordinals bind back to the checksummed inventory and ordered entry reports.
// Retain duplicate paths as separate occurrences, including within one ZIP.
export function logicalInventory(mission, onGap = () => {}) {
  const files = [];
  let ordinal = 0, format = 0, memory = 0;
  for (const { root, report } of sources(mission)) {
    const source = ordinal++;
    memory += report ? Buffer.byteLength(JSON.stringify(report)) : Buffer.byteLength(root.path);
    function add(parts, size, index = null, extra = null, hash = null, modified = root.source.modified) {
      memory += Buffer.byteLength(JSON.stringify(parts));
      if (memory > 64 * 1024 ** 2 || files.length >= 50000) throw new GuardrailError('logical_inventory_limit');
      const ref = [source, index, extra];
      files.push({ root, parts, size, ref, hash, modified, report: extra === null ? report : null,
        key: identity([root.id, index, extra]) });
    }
    function includeExtra(index, parts) {
      const formatIndex = format++;
      if (formatIndex >= (mission.state.formats?.done ?? 0)) return;
      const result = mission.evidence('formats', formatIndex);
      if (result.root !== root.id || result.index !== index) throw new GuardrailError('invalid_checkpoint');
      if (result.issue) onGap(parts, result.issue);
      for (const [i, item] of (result.entries ?? []).entries()) {
        if (item.hash) add([...parts, ...chain(result.entries, i)], item.size, index, i, item.hash, item.modified);
      }
    }
    if (root.type === 'archive') includeExtra(null, [root.path]);
    else if (root.type === 'zip') {
      if (!report) continue;
      for (const [i, e] of report.entries.entries()) {
        const parts = [root.path, ...chain(report.entries, i)];
        if (e.issue === 'unsupported_archive') includeExtra(i, parts);
        else if (!e.issue && e.integrity === 'unread') add(parts, e.size, i, null, null, e.dosTimestamp);
      }
    } else if (root.type !== 'marker') add([root.path], root.source.size);
    if (memory > 64 * 1024 ** 2) throw new GuardrailError('logical_inventory_limit');
  }
  return files;
}

function locations(parts) {
  const result = [];
  for (const [i, path] of parts.entries()) {
    const ancestor = parts.slice(0, i);
    for (let pos = path.indexOf('/'); pos >= 0; pos = path.indexOf('/', pos + 1)) {
      if (result.length >= 64) throw new GuardrailError('folder_depth_limit');
      result.push(JSON.stringify([...ancestor, path.slice(0, pos + 1)]));
    }
    if (i + 1 < parts.length) result.push(JSON.stringify([...ancestor, path]));
  }
  return result;
}

// Invert membership by digest. Count shared occurrences as a multiset, not
// a Cartesian product. Do not compare a folder against its own descendant.
function overlap(files, groups, incomplete) {
  const scopes = new Map(), pairs = new Map();
  let memberships = 0, operations = 0, pathBytes = 0;
  for (const f of files) {
    f.scopes = locations(f.parts).map((key, position) => {
      if (++memberships > 500000) throw new GuardrailError('folder_membership_limit');
      if (!scopes.has(key)) {
        pathBytes += Buffer.byteLength(key);
        if (pathBytes > 16 * 1024 ** 2) throw new GuardrailError('folder_metadata_limit');
        scopes.set(key, { id: scopes.size, key, count: 0, ref: [f.ref, position] });
      }
      const scope = scopes.get(key);
      scope.count++;
      return scope;
    });
  }
  let truncated = false;
  outer: for (const group of groups) {
    const counts = new Map();
    for (const f of group) for (const s of f.scopes) counts.set(s, (counts.get(s) ?? 0) + 1);
    const list = [...counts.keys()];
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      if (++operations > 500000 || pairs.size >= 25000) { truncated = true; break outer; }
      const a = list[i], b = list[j];
      const key = Math.min(a.id,b.id) + '/' + Math.max(a.id,b.id);
      if (!pairs.has(key)) pairs.set(key, { a, b, shared: 0 });
      pairs.get(key).shared += Math.min(counts.get(a), counts.get(b));
    }
  }
  // Remove ancestor pairs even if their common files had unique sizes.
  for (const f of files) for (let i = 0; i < f.scopes.length; i++) for (let j = i + 1; j < f.scopes.length; j++) {
    const a = f.scopes[i].id, b = f.scopes[j].id;
    pairs.delete(Math.min(a,b) + '/' + Math.max(a,b));
  }
  const rows = [...pairs.values()].sort((x,y) => y.shared - x.shared);
  const full = incomplete || truncated ? 0 : rows.filter(p => p.shared === p.a.count && p.shared === p.b.count).length;
  return { full, partial: incomplete || truncated ? 0 : rows.length - full, truncated,
    // Scope coordinates refer to a file occurrence and its ancestor position.
    scopeRefs: [...scopes.values()].map(s => s.ref),
    rows: rows.map(({ a, b, shared }) => [a.id, b.id, shared, a.count - shared, b.count - shared]),
    examples: rows.slice(0, 5).map(({ a, b, shared }) => ({
      left: clean(JSON.parse(a.key).join(' → ')), right: clean(JSON.parse(b.key).join(' → ')),
      shared, leftOther: a.count - shared, rightOther: b.count - shared,
    })) };
}

export function compare(files, issues = {}) {
  const byHash = new Map();
  let bytes = 0, unknown = 0;
  for (const f of files) {
    bytes += f.size;
    if (!Number.isSafeInteger(bytes)) throw new GuardrailError('logical_size_limit');
    if (!f.hash) { if (f.candidate) unknown++; continue; }
    const key = f.size + '/' + f.hash;
    if (!byHash.has(key)) byHash.set(key, []);
    byHash.get(key).push(f);
  }
  const groups = [...byHash.values()].filter(g => g.length > 1)
    .sort((a,b) => b[0].size * (b.length-1) - a[0].size * (a.length-1));
  const incomplete = unknown > 0 || Object.keys(issues).length > 0;
  const trees = overlap(files, groups, incomplete);
  const copies = groups.reduce((n,g) => n + g.length - 1, 0);
  const summary = { files: files.length, bytes, sets: groups.length, copies, unknown, issues,
    differentPaths: groups.filter(g => g.some(f => JSON.stringify(f.parts) !== JSON.stringify(g[0].parts))).length,
    differentDates: groups.filter(g => g.some(f => f.modified !== g[0].modified)).length,
    unmatched: files.length - groups.length - copies - unknown,
    savings: groups.reduce((n,g) => n + g[0].size * (g.length - 1), 0),
    full: trees.full, partial: trees.partial, overlapLimit: trees.truncated,
    incomplete: incomplete || trees.truncated };
  return { summary, overlaps: trees.rows, scopeRefs: trees.scopeRefs,
    groups: groups.map(g => [g[0].hash, g.map(f => f.ref)]),
    examples: groups.slice(0, 5).map(g => ({ size: g[0].size, count: g.length,
      paths: g.slice(0, 3).map(f => clean(f.parts.join(' → '))) })),
    treeExamples: trees.examples };
}

export async function verifyGlobal(mission, bucket, signal, emit, audit) {
  const files = logicalInventory(mission);
  const saved = mission.globalHashes();
  const previousObjects = mission.rememberedObjects();
  const sizes = new Map();
  for (const f of files) sizes.set(f.size, (sizes.get(f.size) ?? 0) + 1);
  const pending = [];
  let total = 0, completed = 0, hashed = 0, cached = 0, last = -Infinity;
  for (const f of files) {
    f.candidate = sizes.get(f.size) > 1;
    if (!f.candidate) continue;
    f.hash ??= saved.get(f.key);
    if (f.parts.length === 1) f.hash ??= previousObjects.get(f.root.id);
    if (f.hash) cached++;
    else { pending.push(f); total += f.size; }
  }
  if (!Number.isSafeInteger(total) || total > 1_000_000_000_000) throw new GuardrailError('logical_size_limit');
  const issues = { ...mission.state.zip?.issues };
  delete issues.unsupported_archive;
  for (const [k,n] of Object.entries(mission.state.formats?.issues ?? {})) issues[k] = (issues[k] ?? 0) + n;
  const counts = { total: cached + pending.length, completed: cached, remaining: pending.length, failed: 0 };
  mission.state.comparison = counts;
  mission.save();
  const budget = { expanded: 0 };
  let previous;
  for (const [i, f] of pending.entries()) {
    signal.throwIfAborted();
    const progress = (n = 0) => {
      if (n && performance.now() - last < 500) return;
      last = performance.now();
      emit({ verification: { global: true, start: 1, files: pending.length, current: i + 1,
        total, read: completed + n, hashed, cached, counts: { ...counts } } });
    };
    progress();
    audit('logical_candidate', { index: i, size: f.size });
    const object = f.root.source;
    try {
      if (!object.etag) throw new ZipIssue('missing_source_identity');
      if (f.report) {
        if (previous !== f.root) {
          budget.expanded = 128 * 1024 ** 2;
          budget.parent = budget.reader = undefined;
          previous = f.root;
        }
        const read = (offset, n) => bucket.range(object, offset, n, signal);
        const member = await openMember(f.report.entries, f.ref[1], read, signal, budget);
        f.hash = await hashMember(member, signal, progress);
      } else f.hash = await bucket.sha256(object, signal, progress);
    } catch (err) {
      signal.throwIfAborted();
      const reason = err instanceof ZipIssue ? err.message :
        err?.$metadata?.httpStatusCode === 403 ? 'access_denied' : transientRead(err);
      if (!reason) throw err;
      issues[reason] = (issues[reason] ?? 0) + 1;
      counts.failed++;
      audit('logical_candidate_failed', { index: i, reason });
    }
    signal.throwIfAborted();
    if (f.hash) {
      mission.rememberLogical(f.key, f.hash);
      hashed++;
      counts.completed++;
    }
    counts.remaining--;
    completed += f.size;
    mission.save();
    emit({ counts: { ...counts } });
    await yieldTurn();
  }
  signal.throwIfAborted();
  const report = compare(files, issues);
  audit('logical_comparison', report.summary);
  mission.finishGlobal(report);
}
