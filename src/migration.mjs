// Deterministic SPEC-011 orchestration. Cloud adapters are injected so this
// state machine can be tested without destination credentials or cloud writes.
import { createHash } from 'node:crypto';
import { GuardrailError } from './s3.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
const canonical = value => JSON.stringify(stable(value));
const fail = code => { throw new GuardrailError(code); };
const keyIsValid = key => typeof key === 'string' && key.length > 0 && key.length <= 1024 &&
  !key.startsWith('/') && !key.includes('\\') && !/[\p{C}]/u.test(key) &&
  !/[*?${}]/.test(key) && !/%(?:2f|5c|2e)/i.test(key) &&
  key.split('/').every(part => part && part !== '.' && part !== '..');
const safeFailure = error => typeof error?.code === 'string' && /^[a-z_]{1,80}$/.test(error.code)
  ? error.code : 'migration_operation_failed';

export function approvedExecution(manifestRecord, approval, scope, maxOperations = 50000,
  maxBytes = 500_000_000_000) {
  if (!manifestRecord || typeof manifestRecord.canonical !== 'string' ||
      hash(manifestRecord.canonical) !== manifestRecord.digest ||
      !Number.isSafeInteger(manifestRecord.version) || manifestRecord.version < 1 ||
      !Number.isSafeInteger(manifestRecord.schemaVersion) || manifestRecord.schemaVersion < 1 ||
      !approval || approval.status !== 'approved' || approval.manifestDigest !== manifestRecord.digest ||
      typeof approval.id !== 'string' || !/^[a-f0-9-]{36}$/.test(approval.id) ||
      approval.manifestVersion !== manifestRecord.version || approval.schemaVersion !== manifestRecord.schemaVersion ||
      canonical(approval.scope) !== canonical(scope)) fail('migration_approval_prerequisite_unmet');
  let body;
  try { body = JSON.parse(manifestRecord.canonical); } catch { fail('migration_manifest_invalid'); }
  if (canonical(body) !== manifestRecord.canonical || body.schemaVersion !== manifestRecord.schemaVersion ||
      canonical(body.scope) !== canonical(scope) ||
      !Array.isArray(body.roots) || !Array.isArray(body.occurrences) || body.occurrences.length > maxOperations ||
      !body.totals || body.totals.unresolved !== 0 || body.blockers?.length) fail('migration_manifest_not_ready');

  const roots = new Map();
  for (const root of body.roots) {
    if (typeof root.id !== 'string' || roots.has(root.id) || typeof root.key !== 'string' ||
        !keyIsValid(root.key) || !root.key.startsWith(scope.source.prefix) ||
        typeof root.etag !== 'string' || !root.etag || root.etag.length > 512 || /[\p{C}]/u.test(root.etag) ||
        !Number.isSafeInteger(root.size) || root.size < 0 ||
        !['source-object','source-container'].includes(root.role)) fail('migration_manifest_invalid');
    roots.set(root.id, root);
  }
  if (roots.size !== body.totals.sourceObjects) fail('migration_manifest_invalid');

  const ids = new Set(), keys = new Set(), rows = [];
  let plannedBytes = 0;
  let prior = '';
  for (const item of body.occurrences) {
    if (!item || typeof item.occurrenceId !== 'string' || ids.has(item.occurrenceId) ||
        item.occurrenceId.localeCompare(prior) < 0) fail('migration_manifest_invalid');
    prior = item.occurrenceId;
    ids.add(item.occurrenceId);
    const root = roots.get(item.sourceObjectId);
    if (!root || item.source?.key !== root.key || item.source?.size !== root.size ||
        item.source?.etag !== root.etag || !Number.isSafeInteger(item.expandedSize) || item.expandedSize < 0 ||
        typeof item.originalPath !== 'string' || item.originalPath.length > 4096 || /[\p{C}]/u.test(item.originalPath) ||
        !Array.isArray(item.archiveAncestry) || item.archiveAncestry.length > 5 ||
        item.archiveAncestry.some(part => typeof part !== 'string' || !part || /[\p{C}]/u.test(part) ||
          part.split('/').some(segment => !segment || segment === '.' || segment === '..')))
      fail('migration_manifest_invalid');
    if (item.operation === 'unresolved') fail('migration_manifest_not_ready');
    if (['copy_standalone','extract_archive_member','exclude_verified_duplicate','exclude_classified_unnecessary'].includes(item.operation)) {
      const ref=item.entryReference;
      const refShape=Array.isArray(ref) && ref.length===2 &&
        ((ref[0]===null && ref[1]===null) ||
          (Number.isSafeInteger(ref[0]) && ref[0]>=0 && (ref[1]===null || (Number.isSafeInteger(ref[1]) && ref[1]>=0))) ||
          (ref[0]===null && Number.isSafeInteger(ref[1]) && ref[1]>=0));
      if (!refShape || item.occurrenceId!==hash(JSON.stringify([root.id,ref[0],ref[1]])) ||
          (item.operation==='copy_standalone' && (root.role!=='source-object' || ref[0]!==null || ref[1]!==null)) ||
          (item.operation==='extract_archive_member' && (root.role!=='source-container' || ref[0]===null && ref[1]===null)))
        fail('migration_manifest_invalid');
    }
    if (item.operation === 'copy_standalone' || item.operation === 'extract_archive_member') {
      if (!keyIsValid(item.destinationKey)) fail('migration_manifest_invalid');
      const normalized = item.destinationKey.normalize('NFC').toLocaleLowerCase('en');
      if (keys.has(normalized)) fail('migration_destination_collision');
      keys.add(normalized);
      plannedBytes += item.expandedSize;
      if (!Number.isSafeInteger(plannedBytes) || plannedBytes > maxBytes) fail('migration_transfer_limit');
      rows.push({ occurrenceId:item.occurrenceId, operation:item.operation, sourceObjectId:item.sourceObjectId,
        source:item.source, originalPath:item.originalPath, archiveAncestry:item.archiveAncestry,
        logicalModified:Number.isSafeInteger(item.logicalModified) && item.logicalModified >= 0 ? item.logicalModified : null,
        sourceStorageClass:typeof item.source.storageClass === 'string' && /^[A-Z0-9_-]{1,32}$/.test(item.source.storageClass)
          ? item.source.storageClass : null,
        entryReference:item.entryReference, sourceSize:item.source.size, expandedSize:item.expandedSize,
        expectedSha256:item.integrity?.verified && /^[a-f0-9]{64}$/.test(item.integrity.sha256 ?? '') ? item.integrity.sha256 : null,
        destinationKey:item.destinationKey });
    } else if (['exclude_verified_duplicate','exclude_classified_unnecessary','source_archive_container','directory_structure'].includes(item.operation)) {
      if (item.destinationKey !== null) fail('migration_manifest_invalid');
      rows.push({ occurrenceId:item.occurrenceId, operation:item.operation, sourceObjectId:item.sourceObjectId });
    } else fail('migration_manifest_invalid');
  }
  if (ids.size !== body.totals.logicalOccurrences) fail('migration_manifest_invalid');
  const journalEstimate = rows.map(row => ({ id:row.occurrenceId, status:'completed',
    ...(row.destinationKey && { destinationKey:row.destinationKey, size:row.expandedSize,
      sha256:'0'.repeat(64), sourceModified:row.source?.modified ?? null, logicalModified:row.logicalModified,
      sourceStorageClass:row.sourceStorageClass }) }));
  if (Buffer.byteLength(JSON.stringify(journalEstimate)) > 7 * 1024 * 1024) fail('migration_checkpoint_limit');
  return { digest:manifestRecord.digest, version:manifestRecord.version, schemaVersion:manifestRecord.schemaVersion,
    approvalId:approval.id, scope:stable(scope), operations:rows, plannedBytes };
}

function newJournal(binding, operations, plannedBytes) {
  return { version:1, binding, plannedBytes, operations:Object.fromEntries(operations.map(row => [row.occurrenceId,
    { status:['exclude_verified_duplicate','exclude_classified_unnecessary'].includes(row.operation) ? 'excluded' :
      ['source_archive_container','directory_structure'].includes(row.operation) ? 'accounted' : 'pending' }])) };
}

function validateJournal(journal, binding, operations, plannedBytes) {
  const byId = new Map(operations.map(row => [row.occurrenceId,row]));
  if (!journal || journal.version !== 1 || journal.plannedBytes !== plannedBytes ||
      canonical(journal.binding) !== canonical(binding) ||
      !journal.operations || Object.keys(journal.operations).length !== operations.length ||
      operations.some(row => {
        const saved=journal.operations[row.occurrenceId];
        if (!saved || !['pending','in_progress','completed','excluded','accounted','failed'].includes(saved.status)) return true;
        if (saved.status === 'completed') return !['copy_standalone','extract_archive_member'].includes(row.operation) ||
          saved.size !== row.expandedSize || saved.destinationKey !== row.destinationKey || !/^[a-f0-9]{64}$/.test(saved.sha256 ?? '');
        if (saved.status === 'excluded') return !['exclude_verified_duplicate','exclude_classified_unnecessary'].includes(row.operation);
        if (saved.status === 'accounted') return !['source_archive_container','directory_structure'].includes(row.operation);
        if (saved.status === 'failed') return !['copy_standalone','extract_archive_member'].includes(row.operation) || !/^[a-z_]{1,80}$/.test(saved.failure ?? '');
        return !['copy_standalone','extract_archive_member'].includes(row.operation);
      }) || Object.keys(journal.operations).some(id => !byId.has(id)))
    fail('migration_checkpoint_invalid');
  return journal;
}

export async function runMigration({ manifestRecord, approval, scope, source, destination, checkpoint,
  approvalValid = async () => true, signal, emit = () => {}, audit = () => {}, maxOperations = 50000,
  maxBytes = 500_000_000_000, maxDurationMs = 6 * 60 * 60 * 1000 }) {
  if (!source || !destination || typeof source.hash !== 'function' || typeof source.transfer !== 'function' ||
      typeof destination.inspect !== 'function' || typeof destination.hash !== 'function' ||
      typeof destination.putIfAbsent !== 'function' || typeof checkpoint?.load !== 'function' ||
      typeof checkpoint?.save !== 'function' || !signal || !Number.isSafeInteger(maxDurationMs) || maxDurationMs < 1)
    fail('migration_adapter_unavailable');
  const execution = approvedExecution(manifestRecord, approval, scope, maxOperations, maxBytes);
  if (!(await approvalValid(execution))) fail('migration_approval_prerequisite_unmet');
  const binding = { digest:execution.digest, version:execution.version, schemaVersion:execution.schemaVersion,
    approvalId:execution.approvalId, scope:execution.scope };
  let journal = await checkpoint.load();
  if (journal) validateJournal(journal, binding, execution.operations, execution.plannedBytes);
  else { journal = newJournal(binding, execution.operations, execution.plannedBytes); await checkpoint.save(journal); }
  const deadlineController = new AbortController();
  const deadlineTimer = setTimeout(() => deadlineController.abort(), maxDurationMs);
  deadlineTimer.unref?.();
  const operationSignal = AbortSignal.any([signal, deadlineController.signal]);

  const summary = () => {
    const counts = { completed:0, excluded:0, accounted:0, failed:0, inProgress:0, pending:0,
      completedBytes:0, plannedBytes:execution.plannedBytes };
    for (const row of Object.values(journal.operations)) {
      const name = row.status === 'in_progress' ? 'inProgress' : row.status;
      if (name in counts) counts[name]++;
      if (row.status === 'completed') counts.completedBytes += row.size;
    }
    return counts;
  };
  try {
  for (const item of execution.operations) {
    if (signal.aborted) return { status:'cancelled', binding, counts:summary() };
    if (deadlineController.signal.aborted) fail('migration_time_limit');
    const record = journal.operations[item.occurrenceId];
    if (['completed','excluded','accounted'].includes(record.status)) continue;
    if (!(await approvalValid(execution))) fail('migration_approval_prerequisite_unmet');
    if (!['copy_standalone','extract_archive_member'].includes(item.operation)) continue;
    record.status = 'in_progress';
    delete record.failure;
    await checkpoint.save(journal);
    if (signal.aborted) return { status:'cancelled', binding, counts:summary() };
    if (deadlineController.signal.aborted) fail('migration_time_limit');
    emit({ occurrenceId:item.occurrenceId, status:'in_progress', counts:summary() });
    audit('migration_operation_started', { occurrenceId:item.occurrenceId, operation:item.operation });
    if (signal.aborted) return { status:'cancelled', binding, counts:summary() };
    if (deadlineController.signal.aborted) fail('migration_time_limit');
    try {
      const existing = await destination.inspect(item.destinationKey, operationSignal);
      let transferred;
      if (existing) {
        const [sourceHash, destinationHash] = await Promise.all([
          source.hash(item, operationSignal), destination.hash(item.destinationKey, operationSignal),
        ]);
        if (sourceHash.size !== item.expandedSize || destinationHash.size !== sourceHash.size ||
            sourceHash.sha256 !== destinationHash.sha256 ||
            (item.expectedSha256 && item.expectedSha256 !== sourceHash.sha256)) {
          record.status = 'failed'; record.failure = 'destination_conflict';
          await checkpoint.save(journal);
          audit('migration_operation_failed', { occurrenceId:item.occurrenceId, reason:record.failure });
          return { status:'blocked', binding, counts:summary(), failure:record.failure };
        }
        transferred = sourceHash;
      } else {
        const verifiedSource = await source.hash(item, operationSignal);
        if (!verifiedSource || verifiedSource.size !== item.expandedSize ||
            !/^[a-f0-9]{64}$/.test(verifiedSource.sha256 ?? '') ||
            (item.expectedSha256 && item.expectedSha256 !== verifiedSource.sha256))
          fail('source_integrity_mismatch');
        transferred = await source.transfer(item, operationSignal, async body => destination.putIfAbsent(
          item.destinationKey, body, item.expandedSize, operationSignal,
          { sourceModified:item.source?.modified, logicalModified:item.logicalModified }));
        if (!transferred || transferred.size !== item.expandedSize || !/^[a-f0-9]{64}$/.test(transferred.sha256 ?? '') ||
            transferred.sha256 !== verifiedSource.sha256 ||
            (item.expectedSha256 && item.expectedSha256 !== transferred.sha256)) fail('source_integrity_mismatch');
        const [written, destinationHash] = await Promise.all([
          destination.inspect(item.destinationKey, operationSignal), destination.hash(item.destinationKey, operationSignal),
        ]);
        if (!written || destinationHash.size !== transferred.size || destinationHash.sha256 !== transferred.sha256)
          fail('destination_integrity_mismatch');
      }
      record.status='completed'; record.size=transferred.size; record.sha256=transferred.sha256;
      record.destinationKey=item.destinationKey; record.sourceModified=item.source?.modified ?? null;
      record.logicalModified=item.logicalModified ?? null; record.sourceStorageClass=item.sourceStorageClass; record.at=Date.now();
      await checkpoint.save(journal);
      audit('migration_operation_completed', { occurrenceId:item.occurrenceId, bytes:record.size });
      emit({ occurrenceId:item.occurrenceId, status:'completed', bytes:record.size, counts:summary() });
    } catch (error) {
      if (signal.aborted) {
        // Keep the operation in progress. Resume must inspect and hash the
        // destination before it can be considered complete.
        await checkpoint.save(journal);
        return { status:'cancelled', binding, counts:summary() };
      }
      record.status='failed'; record.failure=deadlineController.signal.aborted ? 'migration_time_limit' : safeFailure(error); record.at=Date.now();
      await checkpoint.save(journal);
      audit('migration_operation_failed', { occurrenceId:item.occurrenceId, reason:record.failure });
      return { status:'partial', binding, counts:summary(), failure:record.failure };
    }
  }
  const counts=summary();
  return { status:counts.pending || counts.failed || counts.inProgress ? 'partial' : 'ready_for_verification', binding, counts };
  } finally { clearTimeout(deadlineTimer); }
}
