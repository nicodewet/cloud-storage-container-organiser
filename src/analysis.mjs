// Pure functions over the inventory: no AWS, no model. Code does the counting.
import { createHash } from 'node:crypto';

// Object names are attacker-controlled. Escape control, bidi and invisible
// characters (terminal escapes, hidden text) and cap the length.
export function clean(value, max = 200) {
  const text = String(value).replace(/[\p{C}\u2028\u2029]/gu, c => `\\u{${c.codePointAt(0).toString(16)}}`);
  return text.length > max ? `${text.slice(0, max)}…[+${text.length - max} chars]` : text;
}

const basename = key => key.slice(key.lastIndexOf('/') + 1);
const sum = objects => objects.reduce((total, o) => total + o.size, 0);
const isMarker = o => o.key.endsWith('/') && o.size === 0;

function groupBy(items, keyOf) {
  const groups = new Map();
  for (const item of items) {
    const key = keyOf(item);
    if (groups.has(key)) groups.get(key).push(item); else groups.set(key, [item]);
  }
  return groups;
}

function breakdown(objects, keyOf, limit = 15) {
  const rows = [...groupBy(objects, keyOf)]
    .map(([name, list]) => ({ name: clean(name), objects: list.length, bytes: sum(list) }))
    .sort((a, b) => b.bytes - a.bytes);
  return { rows: rows.slice(0, limit), omitted: Math.max(0, rows.length - limit) };
}

function extension(key) {
  const match = /\.([a-z0-9]{1,10})$/i.exec(basename(key));
  return match ? match[1].toLowerCase() : '(none)';
}

// Count all matches, even outside the overview's top 15.
export function extensionTotals({ objects, truncated }, name) {
  const matches = objects.filter(o => extension(o.key) === name);
  const bytes = sum(matches);
  return { complete: !truncated, name, objects: matches.length, bytes, megabytes: bytes / 1_000_000 };
}

function ageBucket(modified, now) {
  if (!modified) return 'unknown';
  const days = (now - Date.parse(modified)) / 86_400_000;
  return days <= 90 ? '0-90 days' : days <= 365 ? '91-365 days' : days <= 1095 ? '1-3 years' : 'over 3 years';
}

export function overview({ objects, truncated }, prefix = '', now = Date.now()) {
  const files = objects.filter(o => !isMarker(o));
  return {
    coverage: {
      complete: !truncated,
      note: 'Current object versions only. Noncurrent versions and incomplete multipart uploads are not visible, so billed storage may be higher.',
    },
    files: files.length,
    folderMarkers: objects.length - files.length,
    totalBytes: sum(files),
    topLevel: breakdown(files, o => {
      const rest = o.key.slice(prefix.length);
      return rest.includes('/') ? rest.slice(0, rest.indexOf('/') + 1) : '(files at root)';
    }),
    byExtension: breakdown(files, o => extension(o.key)),
    byStorageClass: breakdown(files, o => o.storageClass),
    byAge: breakdown(files, o => ageBucket(o.modified, now)),
    largestFiles: [...files].sort((a, b) => b.size - a.size).slice(0, 10).map(o => ({ key: clean(o.key), bytes: o.size })),
  };
}

export function listFolder({ objects }, prefix, folder) {
  const path = prefix + (folder && !folder.endsWith('/') ? `${folder}/` : folder);
  const inside = objects.filter(o => o.key.startsWith(path) && o.key !== path);
  const direct = inside.filter(o => !o.key.slice(path.length).includes('/'));
  const nested = inside.filter(o => o.key.slice(path.length).includes('/'));
  return {
    folder: clean(path || '(root)'), objects: inside.length, bytes: sum(inside),
    subfolders: breakdown(nested, o => o.key.slice(path.length).split('/')[0], 30),
    files: direct.slice(0, 30).map(o => ({ name: clean(basename(o.key)), bytes: o.size, modified: o.modified })),
    filesOmitted: Math.max(0, direct.length - 30),
  };
}

// SUSPECTED only. An ETag is not a reliable content hash (multipart uploads, SSE-KMS).
export function suspectedDuplicates({ objects }) {
  const groups = [];
  for (const sameSize of groupBy(objects.filter(o => o.size > 0), o => o.size).values()) {
    if (sameSize.length < 2) continue;
    for (const members of groupBy(sameSize, o => o.etag).values())
      if (members[0].etag && members.length > 1) groups.push({ basis: 'same size and ETag', members });
    for (const members of groupBy(sameSize, o => basename(o.key)).values())
      if (new Set(members.map(o => o.etag)).size > 1) groups.push({ basis: 'same size and filename, different ETag', members });
  }
  return groups
    .map(g => ({ ...g, redundantBytes: g.members[0].size * (g.members.length - 1) }))
    .sort((a, b) => b.redundantBytes - a.redundantBytes)
    .map((g, i) => ({ id: `dup-${i + 1}`, ...g }));
}

/** Folders whose whole trees have matching relative names, sizes and ETags. */
export function suspectedDuplicateFolders({ objects }) {
  const folders = new Map();
  for (const o of objects.filter(o => !isMarker(o)))
    for (let i = o.key.indexOf('/'); i !== -1; i = o.key.indexOf('/', i + 1)) {
      const path = o.key.slice(0, i + 1);
      if (!folders.has(path)) folders.set(path, { path, files: 0, bytes: 0, hash: createHash('sha256') });
      const folder = folders.get(path); // S3 lists in key order, so hashing order is consistent
      folder.files++; folder.bytes += o.size;
      folder.hash.update(JSON.stringify([o.key.slice(i + 1), o.size, o.etag]));
    }
  const groups = [...groupBy([...folders.values()].filter(f => f.bytes > 0), f => f.hash.digest('hex')).values()].filter(g => g.length > 1);
  // Report only the topmost match: skip a group if every member's parent is itself a match.
  const matched = new Set(groups.flat().map(f => f.path));
  const parent = path => path.slice(0, path.lastIndexOf('/', path.length - 2) + 1);
  return groups.filter(g => !g.every(f => matched.has(parent(f.path))))
    .map(g => ({ folders: g.map(f => f.path), files: g[0].files, bytesEach: g[0].bytes }))
    .sort((a, b) => b.bytesEach - a.bytesEach);
}

const FILE_CHECKS = {
  empty_files: o => o.size === 0,
  system_or_temporary_files: o => /^(\.DS_Store|Thumbs\.db|desktop\.ini|~\$.*|\._.*)$|\.(tmp|temp|bak|swp)$/i.test(basename(o.key)),
  copy_or_version_style_names: o => /(\bcopy\b|\(\d+\)|[ _-](final|old|new|backup|v\d+)\b)/i.test(basename(o.key)),
  problematic_characters: o => /[^\x20-\x7e]|[\\{}^%`\[\]"<>~#|]|^ | $|\/\//.test(o.key),
  no_file_extension: o => extension(o.key) === '(none)',
};

export function organisationalProblems({ objects }, prefix = '') {
  const files = objects.filter(o => !isMarker(o));
  const problems = [];
  const add = (type, items) => {
    if (items.length) problems.push({ type, count: items.length, examples: items.slice(0, 5).map(i => clean(i)) });
  };
  for (const [type, test] of Object.entries(FILE_CHECKS)) add(type, files.filter(test).map(o => o.key));
  add('files_at_root', files.filter(o => !o.key.slice(prefix.length).includes('/')).map(o => o.key));
  add('nested_deeper_than_8_folders', files.filter(o => o.key.slice(prefix.length).split('/').length > 9).map(o => o.key));

  const direct = groupBy(files, o => o.key.slice(0, o.key.lastIndexOf('/') + 1));
  add('folders_with_over_1000_direct_files', [...direct].filter(([, list]) => list.length > 1000).map(([path]) => path || '(root)'));
  const folders = new Set();
  for (const path of direct.keys())
    for (let i = path.indexOf('/'); i !== -1; i = path.indexOf('/', i + 1)) folders.add(path.slice(0, i + 1));
  add('folder_names_differing_only_by_case_or_separator',
    [...groupBy(folders, p => p.toLowerCase().replace(/[ _-]/g, '')).values()].filter(g => g.length > 1).map(g => g.join('  <->  ')));
  return problems;
}
