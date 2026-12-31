import { logicalInventory } from './global.mjs';
import { GuardrailError } from './s3.mjs';

const MAX_QUERY = 160;
const PAGE_SIZE = 25;
const DUPLICATES = new Set(['unknown', 'unique', 'verified', 'unresolved']);
const CLASSIFICATIONS = new Set(['unavailable', 'likely-unnecessary', 'uncertain', 'protected', 'unmatched']);

// Read only validated, already saved mission evidence. This function never
// reaches the storage client and never schedules investigation work.
export function explore(mission, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(key => !['query', 'page', 'type', 'archived', 'minSize', 'maxSize', 'duplicate', 'classification', 'folder'].includes(key)) ||
      typeof (input.query ?? '') !== 'string' || (input.query ?? '').length > MAX_QUERY ||
      !Number.isSafeInteger(input.page ?? 0) || (input.page ?? 0) < 0 ||
      (input.type !== undefined && (typeof input.type !== 'string' || input.type.length > 32)) ||
      (input.duplicate !== undefined && !DUPLICATES.has(input.duplicate)) ||
      (input.classification !== undefined && !CLASSIFICATIONS.has(input.classification)) ||
      (input.folder !== undefined && (typeof input.folder !== 'string' || input.folder.length > 512 || /[\p{C}]/u.test(input.folder))) ||
      (input.archived !== undefined && typeof input.archived !== 'boolean') ||
      (input.minSize !== undefined && (!Number.isSafeInteger(input.minSize) || input.minSize < 0)) ||
      (input.maxSize !== undefined && (!Number.isSafeInteger(input.maxSize) || input.maxSize < 0)) ||
      (input.minSize !== undefined && input.maxSize !== undefined && input.minSize > input.maxSize)) {
    throw new GuardrailError('invalid_exploration_query');
  }
  if (!mission || mission.state.stale || !mission.state.complete) throw new GuardrailError('inventory_unavailable');
  const query = (input.query ?? '').toLocaleLowerCase('en');
  const all = logicalInventory(mission).map(row => {
    const path = row.parts.join('/');
    const name = row.parts.at(-1).split('/').at(-1);
    return { id: row.key, ref: row.ref, path, name, size: row.size, archived: row.parts.length > 1,
      type: row.type ?? row.root.type ?? 'other', source: row.root.path,
      evidence: row.hash ? 'verified-content-hash' : 'saved-inventory', duplicate: 'unknown',
      classification: 'unavailable', issues: [] };
  });
  const byRef = new Map(all.map(row => [JSON.stringify(row.ref), row]));
  if (mission.state.global && !mission.state.stale) {
    const report = mission.globalReport?.();
    for (const row of all) row.duplicate = 'unique';
    for (const group of report?.groups ?? []) for (const ref of group[1]) {
      const row = byRef.get(JSON.stringify(ref));
      if (row) row.duplicate = 'verified';
    }
    for (const row of all) if (report?.summary?.unknown) row.duplicate = row.duplicate === 'verified' ? row.duplicate : 'unresolved';
  }
  if (mission.state.classification && !mission.state.stale) {
    for (const category of ['review', 'system', 'protected']) for (const finding of mission.classificationRows()[category] ?? []) {
      const row = byRef.get(JSON.stringify(finding.ref));
      if (row) row.classification = category === 'review' ? 'uncertain' : category === 'system' ? 'likely-unnecessary' : 'protected';
    }
    for (const row of all) if (row.classification === 'unavailable') row.classification = 'unmatched';
  }
  const rows = all.filter(row => (!query || row.path.toLocaleLowerCase('en').includes(query)) &&
    (!input.folder || row.path.startsWith(input.folder.endsWith('/') ? input.folder : input.folder + '/')) &&
    (!input.type || row.type === input.type) && (input.archived === undefined || row.archived === input.archived) &&
    (!input.duplicate || row.duplicate === input.duplicate) && (!input.classification || row.classification === input.classification) &&
    (input.minSize === undefined || row.size >= input.minSize) && (input.maxSize === undefined || row.size <= input.maxSize))
    .sort((a, b) => a.path.localeCompare(b.path, 'en') || a.id.localeCompare(b.id, 'en'));
  const start = (input.page ?? 0) * PAGE_SIZE;
  return { total: rows.length, page: input.page ?? 0, pageSize: PAGE_SIZE, more: start + PAGE_SIZE < rows.length,
    incomplete: Boolean(mission.state.global?.incomplete || mission.state.formats?.issues && Object.keys(mission.state.formats.issues).length),
    folders: [...new Set(rows.map(row => row.path.split('/').slice(0, -1).join('/')).filter(Boolean))].sort().slice(0, 100),
    gaps: [...Object.entries(mission.state.formats?.issues ?? {}), ...Object.entries(mission.state.zip?.issues ?? {})]
      .map(([reason,count]) => ({reason,count})),
    items: rows.slice(start, start + PAGE_SIZE).map(({ref, ...row}) => row) };
}

export function inspectOccurrence(mission, id) {
  if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) throw new GuardrailError('invalid_occurrence_reference');
  const found = logicalInventory(mission).find(row => row.key === id);
  if (!found) throw new GuardrailError('occurrence_unavailable');
  let duplicate = mission.state.global ? 'unique' : 'unavailable';
  if (mission.state.global) for (const [index, group] of (mission.globalReport()?.groups ?? []).entries())
    if (group[1].some(ref => JSON.stringify(ref) === JSON.stringify(found.ref))) duplicate = `verified set ${index + 1}`;
  let classification = mission.state.classification ? 'unmatched' : 'unavailable';
  let rule;
  if (mission.state.classification) for (const category of ['review','system','protected']) {
    const row = (mission.classificationRows()[category] ?? []).find(item => JSON.stringify(item.ref) === JSON.stringify(found.ref));
    if (row) { classification = category; rule = row.rule; break; }
  }
  return { id: found.key, path: found.parts.join('/'), size: found.size,
    ancestry: found.parts.slice(0, -1), evidence: found.hash ? 'verified-content-hash' : 'saved-inventory',
    sourceType: found.root.type, duplicate, classification, rule };
}
