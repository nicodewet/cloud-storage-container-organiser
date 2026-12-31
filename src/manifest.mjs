import { createHash } from 'node:crypto';
import { logicalInventory } from './global.mjs';
import { GuardrailError } from './s3.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const stable = value => {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  return value;
};
export const canonicalManifest = manifest => JSON.stringify(stable(manifest));

export function generateManifest(mission, scope, plan) {
  if (!mission || mission.state.stale || !plan || plan.version !== 1 || !plan.complete || !plan.ready ||
      plan.blockers.length || plan.basis !== createHash('sha256').update(JSON.stringify([mission.state.fingerprint,mission.state.global,mission.state.classification,mission.state.formats,mission.state.zip])).digest('hex'))
    throw new GuardrailError('manifest_prerequisite_unmet');
  const files = logicalInventory(mission);
  if (Object.keys(plan.items).length !== files.length || files.some(file=>!plan.items[file.key]))
    throw new GuardrailError('manifest_accounting_incomplete');
  const byRef = new Map(files.map(file=>[JSON.stringify(file.ref),file.key]));
  const duplicates = mission.globalReport?.()?.groups ?? [];
  const classifications = mission.classificationRows?.() ?? {};
  const items = files.map(file => {
    const row = plan.items[file.key];
    if (!row) throw new GuardrailError('manifest_accounting_incomplete');
    const disposition = row.disposition;
    let operation;
    if (disposition === 'preserve') operation = 'copy_standalone';
    if (disposition === 'extract-preserve') operation = 'extract_archive_member';
    if (disposition === 'exclude-duplicate') operation = 'exclude_verified_duplicate';
    if (disposition === 'exclude-unnecessary') operation = 'exclude_classified_unnecessary';
    if (disposition === 'unresolved') operation = 'unresolved';
    if (!operation) throw new GuardrailError('manifest_operation_invalid');
    let exclusionEvidence = [];
    if (operation === 'exclude_verified_duplicate') {
      const group = duplicates.find(row=>row[1].some(ref=>JSON.stringify(ref)===JSON.stringify(file.ref)));
      const retainedOccurrenceId = group?.[1].map(ref=>byRef.get(JSON.stringify(ref))).find(id=>id && id!==file.key && !plan.items[id]?.disposition.startsWith('exclude-'));
      if (!group || !retainedOccurrenceId) throw new GuardrailError('duplicate_exclusion_unverified');
      exclusionEvidence = [{kind:'verified-sha256-group',retainedOccurrenceId}];
    }
    if (operation === 'exclude_classified_unnecessary') {
      const finding=(classifications.system??[]).find(row=>JSON.stringify(row.ref)===JSON.stringify(file.ref));
      if (!finding) throw new GuardrailError('unnecessary_exclusion_unverified');
      exclusionEvidence = [{kind:'deterministic-classification',rule:finding.rule}];
    }
    return { occurrenceId: file.key, sourceObjectId: file.root.id, source: {
      key: file.root.source.key, etag: file.root.source.etag ?? null, size: file.root.source.size,
      modified: file.root.source.modified ?? null, storageClass: file.root.source.storageClass ?? null },
      originalPath: file.parts.join('/'), archiveAncestry: file.parts.slice(0,-1),
      entryReference: file.ref.slice(1), expandedSize: file.size,
      integrity: file.hash ? { algorithm:'SHA-256',verified:true } : { verified:false },
      operation, destinationKey: operation.startsWith('exclude_') || operation === 'unresolved' ? null : row.destinationPath,
      disposition, rationale: row.rationale,
      evidence: [file.hash ? 'verified-content-hash' : 'saved-logical-inventory', ...exclusionEvidence] };
  }).sort((a,b)=>a.occurrenceId.localeCompare(b.occurrenceId));
  const roots = [];
  for (let page=0; page<mission.state.pages; page++) for (const root of mission.logicalPage(page))
    roots.push({ id:root.id, key:root.source.key, size:root.source.size, etag:root.source.etag ?? null,
      modified:root.source.modified ?? null, type:root.type, role:['zip','archive'].includes(root.type) ? 'source-container' : 'source-object' });
  roots.sort((a,b)=>a.id.localeCompare(b.id));
  const gaps=[...Object.entries(mission.state.zip?.issues??{}).map(([reason,count])=>({stage:'zip',reason,count})),
    ...Object.entries(mission.state.formats?.issues??{}).map(([reason,count])=>({stage:'formats',reason,count})),
    ...Object.entries(mission.state.global?.issues??{}).map(([reason,count])=>({stage:'duplicates',reason,count}))];
  const body = { schemaVersion:1, scope:{source:{bucket:scope.bucket,prefix:scope.prefix,owner:scope.owner,region:scope.region},
    destination:{bucket:scope.destination,owner:scope.destinationOwner,region:scope.destinationRegion}}, roots, occurrences:items,
    gaps, estimates:{sourceBytes:mission.state.bytes,destinationExpandedBytes:plan.totals.destinationBytes,
      cost:{available:false,reason:'No configured migration pricing assumptions.'}}, totals:{sourceObjects:roots.length,
      logicalOccurrences:items.length,preserved:items.filter(x=>x.operation.startsWith('copy_')||x.operation.startsWith('extract_')).length,
      excluded:items.filter(x=>x.operation.startsWith('exclude_')).length,unresolved:items.filter(x=>x.operation==='unresolved').length,
      sourceBytes:mission.state.bytes,destinationExpandedBytes:plan.totals.destinationBytes}};
  const canonical = canonicalManifest(body);
  return { ...body, digest:hash(canonical), canonical };
}

export function manifestPage(manifest, page) {
  if (!Number.isSafeInteger(page) || page < 0) throw new GuardrailError('invalid_manifest_page');
  const pageSize=50,start=page*pageSize;
  if (start > manifest.occurrences.length) throw new GuardrailError('invalid_manifest_page');
  return { digest:manifest.digest,version:manifest.version,schemaVersion:manifest.schemaVersion,page,pageSize,total:manifest.occurrences.length,
    more:start+pageSize<manifest.occurrences.length,totals:manifest.totals,estimates:manifest.estimates,
    roots:page===0?manifest.roots:undefined,items:manifest.occurrences.slice(start,start+pageSize) };
}
