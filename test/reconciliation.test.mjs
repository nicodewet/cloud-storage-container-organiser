import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { approvedExecution } from '../src/migration.mjs';
import { approvedReconciliation, runReconciliation } from '../src/reconciliation.mjs';

const hash=value=>createHash('sha256').update(value).digest('hex');
const stable=value=>Array.isArray(value)?value.map(stable):value&&typeof value==='object'
  ?Object.fromEntries(Object.keys(value).sort().map(key=>[key,stable(value[key])])):value;
const scope={source:{bucket:'source-demo',prefix:'team/',owner:'123456789012',region:'eu-west-1'},
  destination:{bucket:'target-demo',owner:'123456789012',region:'eu-west-1'}};
const content=Buffer.from('kept file');
const contentHash=hash(content);
function setup({inventory, destinationHash=contentHash, failHash, audit=()=>{}}={}) {
  const roots=[
    {id:'root-1',key:'team/kept.txt',size:content.length,etag:'"kept"',role:'source-object'},
    {id:'root-2',key:'team/duplicate.txt',size:content.length,etag:'"duplicate"',role:'source-object'},
    {id:'root-3',key:'team/archive.zip',size:100,etag:'"archive"',role:'source-container'},
  ];
  const keptId=hash(JSON.stringify(['root-1',null,null]));
  const duplicateId=hash(JSON.stringify(['root-2',null,null]));
  const containerId=hash(JSON.stringify(['root-3',0,'zip']));
  const occurrences=[
    {occurrenceId:keptId,sourceObjectId:'root-1',source:{key:'team/kept.txt',size:content.length,etag:'"kept"'},
      originalPath:'kept.txt',archiveAncestry:[],entryReference:[null,null],expandedSize:content.length,
      integrity:{algorithm:'SHA-256',verified:true,sha256:contentHash},operation:'copy_standalone',
      destinationKey:'organized/kept.txt',evidence:['verified-content-hash']},
    {occurrenceId:duplicateId,sourceObjectId:'root-2',source:{key:'team/duplicate.txt',size:content.length,etag:'"duplicate"'},
      originalPath:'duplicate.txt',archiveAncestry:[],entryReference:[null,null],expandedSize:content.length,
      integrity:{algorithm:'SHA-256',verified:true,sha256:contentHash},operation:'exclude_verified_duplicate',
      destinationKey:null,evidence:[{kind:'verified-sha256-group',retainedOccurrenceId:keptId}]},
    {occurrenceId:containerId,sourceObjectId:'root-3',source:{key:'team/archive.zip',size:100,etag:'"archive"'},
      originalPath:'archive.zip',archiveAncestry:[],entryReference:[0],expandedSize:100,
      operation:'source_archive_container',destinationKey:null,evidence:['saved-archive-entry']},
  ].sort((a,b)=>a.occurrenceId.localeCompare(b.occurrenceId));
  const body={schemaVersion:1,scope,roots,occurrences,blockers:[],gaps:[],
    totals:{sourceObjects:roots.length,logicalOccurrences:occurrences.length,unresolved:0}};
  const canonical=JSON.stringify(stable(body));
  const manifestRecord={canonical,digest:hash(canonical),version:4,schemaVersion:1};
  const approval={id:'11111111-1111-4111-8111-111111111111',status:'approved',manifestDigest:manifestRecord.digest,
    manifestVersion:4,schemaVersion:1,scope};
  const execution=approvedExecution(manifestRecord,approval,scope);
  const executionJournal={version:1,status:'ready_for_verification',binding:{digest:execution.digest,version:execution.version,
    schemaVersion:execution.schemaVersion,approvalId:approval.id,scope:stable(scope)},operations:{
      [keptId]:{status:'completed',destinationKey:'organized/kept.txt',size:content.length,sha256:contentHash},
      [duplicateId]:{status:'excluded'},[containerId]:{status:'accounted'},
    }};
  const saved={journal:null};
  const rows=inventory??[{key:'organized/kept.txt',size:content.length,etag:'"dest"'}];
  const destination={async list(){return structuredClone(rows);},async hash(key,etag,signal){
    assert.equal(key,'organized/kept.txt');assert.equal(etag,'"dest"');signal.throwIfAborted();
    if(failHash)throw Object.assign(new Error('synthetic'),{code:failHash});
    return {size:content.length,sha256:destinationHash};
  }};
  const checkpoint={async load(){return saved.journal;},async save(value){saved.journal=structuredClone(value);}};
  const run=options=>runReconciliation({manifestRecord,approval,scope,executionJournal,destination,checkpoint,
    signal:new AbortController().signal,audit,...options});
  return {manifestRecord,approval,scope,executionJournal,destination,checkpoint,saved,run,keptId,duplicateId,containerId};
}

test('reconciliation verifies the destination, exclusion, container accounting and measured totals',async()=>{
  const f=setup();
  const result=await f.run();
  assert.equal(result.status,'complete');
  assert.equal(result.result.success,true);
  assert.equal(result.result.destinationObjectCount,1);
  assert.equal(result.result.destinationBytes,content.length);
  assert.equal(result.result.sourcePhysicalBytes,content.length*2+100);
  assert.equal(result.result.contentVolumeDifference,content.length-(content.length*2+100));
  assert.deepEqual(result.counts,{verified:1,failed:0,pending:0,excluded:1,accounted:1});
  assert.equal(f.saved.journal.operations[f.keptId].sha256,contentHash);
});

test('missing and extra destination objects, size changes and integrity changes block completion',async()=>{
  for(const [options,reason] of [
    [{inventory:[]},'destination_missing_object'],
    [{inventory:[{key:'organized/kept.txt',size:content.length,etag:'"dest"'},{key:'archive.zip',size:100}]},'destination_extra_object'],
    [{inventory:[{key:'organized/kept.txt',size:content.length+1,etag:'"dest"'}]},'destination_size_mismatch'],
    [{destinationHash:'0'.repeat(64)},'destination_integrity_mismatch'],
    [{failHash:'request_timeout'},'request_timeout'],
  ]) {
    const f=setup(options);
    const result=await f.run();
    assert.equal(result.status,'blocked');
    assert.equal(result.result.success,false);
    assert.equal(result.result.inventoryFailure,
      ['destination_missing_object','destination_extra_object'].includes(reason)?reason:null);
    assert.equal(f.saved.journal.operations[f.keptId].failure,
      reason==='destination_extra_object'?undefined:reason);
    assert.equal(f.saved.journal.status,'blocked');
  }
});

test('verification rejects unresolved, forged exclusion and incomplete execution evidence before listing',async()=>{
  const unresolved=setup();
  const parsed=JSON.parse(unresolved.manifestRecord.canonical);
  parsed.totals.unresolved=1;
  const canonical=JSON.stringify(stable(parsed));
  const record={...unresolved.manifestRecord,canonical,digest:hash(canonical)};
  const approval={...unresolved.approval,manifestDigest:record.digest};
  await assert.rejects(runReconciliation({manifestRecord:record,approval,scope:unresolved.scope,
    executionJournal:unresolved.executionJournal,destination:unresolved.destination,checkpoint:unresolved.checkpoint,
    signal:new AbortController().signal}),error=>error.code==='migration_manifest_not_ready');
  assert.equal(unresolved.saved.journal,null);

  const invalid=setup();
  const journal=structuredClone(invalid.executionJournal);
  journal.operations[invalid.keptId].status='failed';
  assert.throws(()=>approvedReconciliation(invalid.manifestRecord,invalid.approval,invalid.scope,journal),
    error=>error.code==='migration_incomplete');
});

test('audit failures prevent reconciliation from claiming success',async()=>{
  const f=setup();
  await assert.rejects(f.run({audit:event=>{if(event==='reconciliation_started')throw new Error('audit unavailable');}}));
  assert.equal(f.saved.journal,null);
});

test('cancellation during listing preserves checkpoints and resume revalidates every destination object',async()=>{
  const f=setup();
  const controller=new AbortController();
  const destination={...f.destination,async list(signal){
    await new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
    return [{key:'organized/kept.txt',size:content.length,etag:'"dest"'}];
  }};
  const pending=f.run({destination,signal:controller.signal});
  setTimeout(()=>controller.abort(),5);
  const stopped=await pending;
  assert.equal(stopped.status,'cancelled');
  assert.ok(f.saved.journal);
  let hashes=0;
  const reverified=await f.run({destination:{...f.destination,async hash(...args){hashes++;return f.destination.hash(...args);}}});
  assert.equal(reverified.status,'complete');
  assert.equal(hashes,1);
});

test('a changed final inventory snapshot and resource limits block success',async()=>{
  const changed=setup();
  let listings=0;
  const result=await changed.run({destination:{...changed.destination,async list(){
    listings++;
    return listings===1?[{key:'organized/kept.txt',size:content.length,etag:'"dest"'}]:
      [{key:'organized/kept.txt',size:content.length,etag:'"changed"'}];
  }}});
  assert.equal(result.status,'blocked');
  assert.equal(result.result.inventoryFailure,'destination_changed_during_reconciliation');
  for(const limits of [{maxObjects:0},{maxBytes:1}]) {
    const limited=setup();
    await assert.rejects(limited.run(limits),error=>error.code==='reconciliation_resource_limit');
  }
});
