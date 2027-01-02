import { createHash } from 'node:crypto';
import { approvedExecution } from './migration.mjs';
import { GuardrailError } from './s3.mjs';

const stable=value=>Array.isArray(value)?value.map(stable):value&&typeof value==='object'
  ? Object.fromEntries(Object.keys(value).sort().map(key=>[key,stable(value[key])])):value;
const canonical=value=>JSON.stringify(stable(value));
const digest=value=>createHash('sha256').update(typeof value==='string'?value:canonical(value)).digest('hex');
const fail=code=>{throw new GuardrailError(code);};
const safeFailure=error=>typeof error?.code==='string'&&/^[a-z_]{1,80}$/.test(error.code)
  ? error.code : 'reconciliation_operation_failed';

export function approvedReconciliation(manifestRecord, approval, scope, executionJournal) {
  const execution=approvedExecution(manifestRecord,approval,scope);
  if(!executionJournal||executionJournal.version!==1||executionJournal.status!=='ready_for_verification'||
      canonical(executionJournal.binding)!==canonical({digest:execution.digest,version:execution.version,
        schemaVersion:execution.schemaVersion,approvalId:execution.approvalId,scope:execution.scope})||
      !executionJournal.operations||Object.keys(executionJournal.operations).length!==execution.operations.length)
    fail('reconciliation_execution_invalid');
  for(const operation of execution.operations) {
    const saved=executionJournal.operations[operation.occurrenceId];
    if(!saved) fail('reconciliation_execution_invalid');
    if(['copy_standalone','extract_archive_member'].includes(operation.operation)) {
      if(saved.status!=='completed'||saved.destinationKey!==operation.destinationKey||saved.size!==operation.expandedSize||
          !/^[a-f0-9]{64}$/.test(saved.sha256??'')) fail('migration_incomplete');
    } else if(['exclude_verified_duplicate','exclude_classified_unnecessary'].includes(operation.operation)) {
      if(saved.status!=='excluded') fail('reconciliation_execution_invalid');
    } else if(['source_archive_container','directory_structure'].includes(operation.operation)) {
      if(saved.status!=='accounted') fail('reconciliation_execution_invalid');
    }
  }
  const body=JSON.parse(manifestRecord.canonical);
  const byId=new Map(body.occurrences.map(item=>[item.occurrenceId,item]));
  for(const item of body.occurrences) {
    if(item.operation==='exclude_verified_duplicate') {
      const evidence=item.evidence?.find(row=>row?.kind==='verified-sha256-group');
      const retained=byId.get(evidence?.retainedOccurrenceId);
      const verified=retained&&executionJournal.operations[retained.occurrenceId];
      if(!evidence||!retained||!['copy_standalone','extract_archive_member'].includes(retained.operation)||
          !retained.integrity?.verified||!item.integrity?.verified||retained.integrity.algorithm!=='SHA-256'||
          item.integrity.algorithm!=='SHA-256'||retained.integrity.sha256!==item.integrity.sha256||
          retained.expandedSize!==item.expandedSize||verified?.status!=='completed'||verified.sha256!==item.integrity.sha256)
        fail('reconciliation_exclusion_unverified');
    }
    if(item.operation==='exclude_classified_unnecessary'&&
        !item.evidence?.some(row=>row?.kind==='deterministic-classification'&&/^[a-z0-9_-]{1,80}$/.test(row.rule??'')))
      fail('reconciliation_exclusion_unverified');
  }
  const writes=execution.operations.filter(item=>['copy_standalone','extract_archive_member'].includes(item.operation));
  return {execution,body,writes,executionDigest:createHash('sha256').update(JSON.stringify(executionJournal)).digest('hex'),
    sourcePhysicalBytes:body.roots.reduce((sum,row)=>sum+row.size,0),
    expectedDestinationBytes:writes.reduce((sum,row)=>sum+row.expandedSize,0)};
}

function journalFor(plan) {
  return {version:1,binding:{manifestDigest:plan.execution.digest,approvalId:plan.execution.approvalId,
    schemaVersion:plan.execution.schemaVersion,scope:plan.execution.scope,executionDigest:plan.executionDigest},
    operations:Object.fromEntries(plan.execution.operations.map(item=>[item.occurrenceId,{status:'pending'}]))};
}

function validateJournal(journal,plan) {
  const expected=journalFor(plan);
  if(!journal||journal.version!==1||canonical(journal.binding)!==canonical(expected.binding)||
      !journal.operations||Object.keys(journal.operations).length!==plan.execution.operations.length||
      plan.execution.operations.some(item=>!journal.operations[item.occurrenceId]||
        !['pending','verified','excluded','accounted','failed'].includes(journal.operations[item.occurrenceId].status))||
      Object.keys(journal.operations).some(id=>!expected.operations[id])) fail('reconciliation_checkpoint_invalid');
  return journal;
}

const listingDigest=rows=>digest(rows.map(row=>[row.key,row.size,row.etag??null]).sort((a,b)=>a[0].localeCompare(b[0])));

export async function runReconciliation({manifestRecord,approval,scope,executionJournal,destination,checkpoint,
  approvalValid=async()=>true,signal,emit=()=>{},audit=()=>{},maxObjects=50000,maxBytes=1_000_000_000_000,
  maxDurationMs=6*60*60*1000}) {
  if(!destination||typeof destination.list!=='function'||typeof destination.hash!=='function'||
      typeof checkpoint?.load!=='function'||typeof checkpoint?.save!=='function'||!signal||
      !Number.isSafeInteger(maxDurationMs)||maxDurationMs<1) fail('reconciliation_adapter_unavailable');
  const plan=approvedReconciliation(manifestRecord,approval,scope,executionJournal);
  if(plan.writes.length>maxObjects||plan.expectedDestinationBytes>maxBytes) fail('reconciliation_resource_limit');
  if(!(await approvalValid(plan.execution))) fail('reconciliation_approval_invalid');
  const journal=await checkpoint.load()??journalFor(plan);
  validateJournal(journal,plan);
  const deadline=new AbortController();
  const timer=setTimeout(()=>deadline.abort(),maxDurationMs);timer.unref?.();
  const opSignal=AbortSignal.any([signal,deadline.signal]);
  const summary=()=>{
    const counts={verified:0,failed:0,pending:0,excluded:0,accounted:0};
    for(const row of Object.values(journal.operations)) if(row.status in counts) counts[row.status]++;
    return counts;
  };
  const save=async()=>checkpoint.save(journal);
  try {
    audit('reconciliation_started',{digest:plan.execution.digest,approvalId:plan.execution.approvalId});
    await save();
    if(signal.aborted)return {status:'cancelled',counts:summary()};
    const expected=new Map(plan.writes.map(item=>[item.destinationKey,item]));
    let inventory=[];let listingFailure=null;
    try { inventory=await destination.list(opSignal); }
    catch(error) { if(signal.aborted)return {status:'cancelled',counts:summary()};
      listingFailure=deadline.signal.aborted?'reconciliation_time_limit':safeFailure(error); }
    const seen=new Map();let extra=0;
    if(!listingFailure) for(const row of inventory) {
      if(!row||typeof row.key!=='string'||!Number.isSafeInteger(row.size)||row.size<0) {listingFailure='destination_listing_invalid';break;}
      if(seen.has(row.key)) {listingFailure='destination_listing_duplicate';break;}
      if(!expected.has(row.key)) extra++;
      else seen.set(row.key,row);
    }
    if(!listingFailure&&inventory.length>maxObjects) listingFailure='reconciliation_object_limit';
    const actualBytes=listingFailure?0:inventory.reduce((sum,row)=>sum+row.size,0);
    if(!listingFailure&&actualBytes>maxBytes) listingFailure='reconciliation_read_limit';
    let inventoryFailure=listingFailure??(extra?'destination_extra_object':seen.size!==expected.size?'destination_missing_object':null);
    if(inventoryFailure) audit('reconciliation_inventory_failed',{reason:inventoryFailure,count:inventory.length});
    for(const item of plan.execution.operations) {
      if(signal.aborted)return {status:'cancelled',counts:summary(),destinationBytes:actualBytes};
      if(deadline.signal.aborted) {inventoryFailure='reconciliation_time_limit';break;}
      if(!(await approvalValid(plan.execution)))fail('reconciliation_approval_invalid');
      const record=journal.operations[item.occurrenceId];
      if(['exclude_verified_duplicate','exclude_classified_unnecessary'].includes(item.operation)) {
        record.status='excluded';await save();audit('reconciliation_exclusion_verified',{occurrenceId:item.occurrenceId});continue;
      }
      if(['source_archive_container','directory_structure'].includes(item.operation)) {
        record.status='accounted';await save();audit('reconciliation_operation_accounted',{occurrenceId:item.occurrenceId});continue;
      }
      const listed=seen.get(item.destinationKey);
      if(!listed) {record.status='failed';record.failure=inventoryFailure??'destination_missing_object';await save();continue;}
      if(listed.size!==item.expandedSize||listed.size!==executionJournal.operations[item.occurrenceId].size) {
        record.status='failed';record.failure='destination_size_mismatch';await save();continue;
      }
      try {
        const actual=await destination.hash(item.destinationKey,listed.etag,opSignal);
        const expectedSha=executionJournal.operations[item.occurrenceId].sha256;
        if(actual.size!==listed.size||actual.sha256!==expectedSha||
            (item.expectedSha256&&actual.sha256!==item.expectedSha256)) fail('destination_integrity_mismatch');
        record.status='verified';record.size=actual.size;record.sha256=actual.sha256;record.destinationKey=item.destinationKey;
        record.at=Date.now();await save();audit('reconciliation_operation_verified',{occurrenceId:item.occurrenceId,bytes:actual.size});
        emit({occurrenceId:item.occurrenceId,status:'verified',counts:summary()});
      } catch(error) {
        if(signal.aborted)return {status:'cancelled',counts:summary(),destinationBytes:actualBytes};
        record.status='failed';record.failure=deadline.signal.aborted?'reconciliation_time_limit':safeFailure(error);
        await save();audit('reconciliation_operation_failed',{occurrenceId:item.occurrenceId,reason:record.failure});
      }
    }
    let snapshotStable=false;
    if(!signal.aborted&&!deadline.signal.aborted&&!listingFailure) {
      try { const finalInventory=await destination.list(opSignal);
        snapshotStable=listingDigest(inventory)===listingDigest(finalInventory);
        if(!snapshotStable)inventoryFailure='destination_changed_during_reconciliation';
      } catch(error) {
        if(signal.aborted)return {status:'cancelled',counts:summary(),destinationBytes:actualBytes};
        inventoryFailure=deadline.signal.aborted?'reconciliation_time_limit':safeFailure(error);
      }
    }
    if(deadline.signal.aborted)inventoryFailure='reconciliation_time_limit';
    const counts=summary();
    const success=!signal.aborted&&!inventoryFailure&&snapshotStable&&counts.failed===0&&counts.pending===0&&
      counts.verified===plan.writes.length&&counts.excluded===plan.execution.operations.filter(item=>
        ['exclude_verified_duplicate','exclude_classified_unnecessary'].includes(item.operation)).length&&
      counts.accounted===plan.execution.operations.filter(item=>['source_archive_container','directory_structure'].includes(item.operation)).length;
    const result={status:success?'verified':'blocked',success,current:success,integrity:success,accounted:success,
      digest:plan.execution.digest,approvalId:plan.execution.approvalId,scope:plan.execution.scope,
      destination:plan.execution.scope.destination.bucket,counts,sourcePhysicalBytes:plan.sourcePhysicalBytes,
      destinationObjectCount:inventory.length,destinationBytes:actualBytes,
      contentVolumeDifference:actualBytes-plan.sourcePhysicalBytes,unresolved:success?0:Math.max(1,counts.failed+counts.pending),
      unresolvedArchives:success?0:plan.body.gaps?.filter(row=>row.stage==='formats'||row.stage==='zip').reduce((n,row)=>n+row.count,0)??0,
      inventoryFailure,snapshotStable,at:Date.now()};
    journal.status=result.status;journal.result=result;await save();
    audit('reconciliation_finished',{digest:result.digest,status:result.status,counts});
    return {status:success?'complete':'blocked',result,counts};
  } finally {clearTimeout(timer);}
}
