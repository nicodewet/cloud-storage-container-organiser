import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { approvedExecution, runMigration } from '../src/migration.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const occurrence = entryReference => digest(Buffer.from(JSON.stringify(['root-1',...entryReference])));
const refItem = (entryReference, changes={}) => ({...item,entryReference,occurrenceId:occurrence(entryReference),...changes});
const stable=value=>Array.isArray(value)?value.map(stable):value&&typeof value==='object'
  ? Object.fromEntries(Object.keys(value).sort().map(key=>[key,stable(value[key])])):value;
const scope={source:{bucket:'source-demo',prefix:'team/',owner:'123456789012',region:'eu-west-1'},
  destination:{bucket:'target-demo',owner:'123456789012',region:'eu-west-1'}};
const content=Buffer.from('approved synthetic file');
const item={occurrenceId:occurrence([null,null]),sourceObjectId:'root-1',operation:'copy_standalone',
  source:{key:'team/file.txt',size:content.length,etag:'"source"',modified:'2025-01-01T00:00:00.000Z',storageClass:'STANDARD_IA'},
  originalPath:'file.txt',archiveAncestry:[],entryReference:[null,null],logicalModified:1735689600,sourceSize:content.length,
  expandedSize:content.length,expectedSha256:digest(content),destinationKey:'organized/file.txt'};
function fixture({rows=[item], existing, failTransfer, rootRole='source-object'}={}) {
  const body={schemaVersion:1,scope,roots:[{id:'root-1',key:'team/file.txt',size:content.length,etag:'"source"',role:rootRole}],
    occurrences:rows,blockers:[],totals:{sourceObjects:1,logicalOccurrences:rows.length,unresolved:0}};
  const canonical=JSON.stringify(stable(body));
  const manifestRecord={digest:digest(Buffer.from(canonical)),canonical,version:3,schemaVersion:1};
  const approval={id:'11111111-1111-4111-8111-111111111111',status:'approved',manifestDigest:manifestRecord.digest,
    manifestVersion:3,schemaVersion:1,scope};
  let journal;
  const saved=new Map(existing ? [[item.destinationKey,Buffer.from(existing)]] : []);
  const writes=[];
  const source={
    async hash() { return {size:content.length,sha256:digest(content)}; },
    async transfer(_item,signal,putIfAbsent) {
      if (failTransfer) throw Object.assign(new Error('synthetic failure'),{code:failTransfer});
      signal.throwIfAborted();
      await putIfAbsent(Buffer.from(content));
      return {size:content.length,sha256:digest(content)};
    },
  };
  const destination={
    async inspect(key) { return saved.has(key) ? {size:saved.get(key).length} : null; },
    async hash(key) { const value=saved.get(key); return {size:value.length,sha256:digest(value)}; },
    async putIfAbsent(key,body) {
      if (saved.has(key)) throw Object.assign(new Error(),{code:'destination_conflict'});
      saved.set(key,Buffer.from(body)); writes.push(key);
    },
  };
  const checkpoint={async load(){return journal;},async save(value){journal=structuredClone(value);}};
  return {manifestRecord,approval,source,destination,checkpoint,writes,saved,get journal(){return journal;}};
}
const run=options=>runMigration({...options,scope:options.scope??scope,signal:options.signal??new AbortController().signal});

test('approved execution writes only manifest keys and resumes from its durable operation journal', async () => {
  const f=fixture();
  const first=await run(f);
  assert.equal(first.status,'ready_for_verification');
  assert.deepEqual(f.writes,['organized/file.txt']);
  assert.equal(first.counts.completed,1);
  assert.equal(first.counts.completedBytes,content.length);
  const resumed=await run(f);
  assert.equal(resumed.status,'ready_for_verification');
  assert.deepEqual(f.writes,['organized/file.txt']);
  assert.equal(f.journal.binding.digest,f.manifestRecord.digest);
  assert.equal(f.journal.operations[item.occurrenceId].sourceModified,item.source.modified);
  assert.equal(f.journal.operations[item.occurrenceId].logicalModified,item.logicalModified);
  assert.equal(f.journal.operations[item.occurrenceId].sourceStorageClass,item.source.storageClass);
  assert.equal(f.journal.operations[item.occurrenceId].sha256,digest(content));
});

test('an exact pre-existing object is resumable while different content blocks without overwriting', async () => {
  const exact=fixture({existing:content});
  const resumed=await run(exact);
  assert.equal(resumed.status,'ready_for_verification');
  assert.equal(resumed.counts.completed,1);
  assert.deepEqual(exact.writes,[]);

  const conflict=fixture({existing:Buffer.from('other content')});
  const blocked=await run(conflict);
  assert.equal(blocked.status,'blocked');
  assert.equal(blocked.failure,'destination_conflict');
  assert.deepEqual(conflict.writes,[]);
});

test('authority and manifest validation fail before any destination request', async () => {
  const f=fixture();
  await assert.rejects(run({...f,approval:{...f.approval,manifestDigest:'0'.repeat(64)}}),error=>error.code==='migration_approval_prerequisite_unmet');
  const unsafe=fixture({rows:[{...item,destinationKey:'../outside'}]});
  await assert.rejects(run(unsafe),error=>error.code==='migration_manifest_invalid');
  for(const key of ['safe%2f..%2foutside','safe%5c..','safe*','safe?','${aws:username}']) {
    const hostile=fixture({rows:[{...item,destinationKey:key}]});
    assert.throws(()=>approvedExecution(hostile.manifestRecord,hostile.approval,scope),error=>error.code==='migration_manifest_invalid');
  }
  const collision=fixture({rows:[
    refItem([null,0],{operation:'extract_archive_member',destinationKey:'Organized/file.txt'}),
    refItem([null,1],{operation:'extract_archive_member',destinationKey:'organized/file.txt'}),
  ],rootRole:'source-container'});
  assert.throws(()=>approvedExecution(collision.manifestRecord,collision.approval,scope),
    error=>error.code==='migration_destination_collision');
  assert.throws(()=>approvedExecution(f.manifestRecord,f.approval,scope,50000,1),error=>error.code==='migration_transfer_limit');
  assert.deepEqual(f.writes,[]);
  assert.deepEqual(unsafe.writes,[]);
});

test('operations dispatch in stable manifest order and account exact byte totals', async () => {
  const rows=[
    refItem([null,0],{operation:'extract_archive_member',originalPath:'backup.tar/first.txt',destinationKey:'organized/first.txt'}),
    refItem([null,1],{operation:'extract_archive_member',originalPath:'backup.tar/second.txt',destinationKey:'organized/second.txt'}),
  ].sort((a,b)=>a.occurrenceId.localeCompare(b.occurrenceId));
  const f=fixture({rows,rootRole:'source-container'});
  const result=await run(f);
  assert.equal(result.status,'ready_for_verification');
  assert.deepEqual(f.writes,rows.map(row=>row.destinationKey));
  assert.equal(result.counts.completedBytes,content.length*2);
  assert.equal(result.counts.plannedBytes,content.length*2);
});

test('approval, manifest, source and scope rejection matrix fails before writes', async () => {
  const base=fixture();
  const rejected=[
    {...base,approval:null},
    {...base,approval:{...base.approval,status:'declined'}},
    {...base,approval:{...base.approval,manifestVersion:base.approval.manifestVersion+1}},
    {...base,manifestRecord:{...base.manifestRecord,canonical:base.manifestRecord.canonical+' '}},
    {...base,scope:{...scope,destination:{...scope.destination,bucket:'another-target'}}},
    {...base,approvalValid:async()=>false},
    {...base,manifestRecord:(()=>{const parsed=JSON.parse(base.manifestRecord.canonical);parsed.blockers=['unresolved'];
      const canonical=JSON.stringify(stable(parsed));return {...base.manifestRecord,canonical,digest:digest(Buffer.from(canonical))};})()},
  ];
  for(const candidate of rejected) {
    await assert.rejects(run(candidate));
    assert.deepEqual(candidate.writes,[]);
  }

  const changed=fixture();
  changed.source.hash=async()=>{throw Object.assign(new Error('source changed'),{code:'source_identity_changed'});};
  const result=await run(changed);
  assert.equal(result.status,'partial');
  assert.equal(result.failure,'source_identity_changed');
  assert.deepEqual(changed.writes,[]);
});

test('forged occurrence IDs and source roots outside the approved prefix are rejected', async () => {
  const forged=fixture({rows:[{...item,occurrenceId:'f'.repeat(64)}]});
  await assert.rejects(run(forged),error=>error.code==='migration_manifest_invalid');
  assert.deepEqual(forged.writes,[]);

  const outside=fixture();
  const body=JSON.parse(outside.manifestRecord.canonical);
  body.roots[0].key='other/file.txt';
  body.occurrences[0].source.key='other/file.txt';
  const canonical=JSON.stringify(stable(body));
  const record={...outside.manifestRecord,canonical,digest:digest(Buffer.from(canonical))};
  const approval={...outside.approval,manifestDigest:record.digest};
  await assert.rejects(run({...outside,manifestRecord:record,approval}),error=>error.code==='migration_manifest_invalid');
  assert.deepEqual(outside.writes,[]);
});

test('exclusions and source containers are checkpointed without destination writes', async () => {
  const rows=[
    refItem([null,0],{operation:'exclude_verified_duplicate',destinationKey:null}),
    refItem([null,1],{operation:'exclude_classified_unnecessary',destinationKey:null}),
    {...item,occurrenceId:'3'.repeat(64),operation:'source_archive_container',destinationKey:null},
    {...item,occurrenceId:'4'.repeat(64),operation:'directory_structure',destinationKey:null},
  ];
  const f=fixture({rows});
  const result=await run(f);
  assert.equal(result.status,'ready_for_verification');
  assert.equal(result.counts.excluded,2);
  assert.equal(result.counts.accounted,2);
  assert.equal(result.counts.completed,0);
  assert.deepEqual(f.writes,[]);
});

test('approved sequential archive members use explicit parent and leaf references', async () => {
  const extracted=fixture({rootRole:'source-container',rows:[{...refItem([null,0]),operation:'extract_archive_member',
    originalPath:'backup.tar/file.txt',archiveAncestry:['backup.tar']}]});
  const result=await run(extracted);
  assert.equal(result.status,'ready_for_verification');
  assert.deepEqual(extracted.writes,['organized/file.txt']);
});

test('failures are checkpointed and a later run can recover without changing approved scope', async () => {
  const f=fixture({failTransfer:'aws_unavailable'});
  const failed=await run(f);
  assert.equal(failed.status,'partial');
  assert.equal(f.journal.operations[item.occurrenceId].status,'failed');
  assert.equal(f.journal.operations[item.occurrenceId].failure,'aws_unavailable');
  f.source.transfer=async (_item,signal,putIfAbsent)=>{
    signal.throwIfAborted(); await putIfAbsent(Buffer.from(content));
    return {size:content.length,sha256:digest(content)};
  };
  const recovered=await run(f);
  assert.equal(recovered.status,'ready_for_verification');
  assert.equal(f.writes.length,1);
});

test('source and destination timeout or throttling failures stay categorized and incomplete', async () => {
  for(const code of ['source_unavailable','request_timeout','slow_down']) {
    const f=fixture();
    if(code==='slow_down') f.destination.putIfAbsent=async()=>{throw Object.assign(new Error('throttled'),{code});};
    else f.source.hash=async()=>{throw Object.assign(new Error('source unavailable'),{code});};
    const result=await run(f);
    assert.equal(result.status,'partial');
    assert.equal(result.failure,code);
    assert.equal(f.journal.operations[item.occurrenceId].status,'failed');
    assert.deepEqual(f.writes,[]);
  }
});

test('source size changes and destination size or digest uncertainty block resumed objects', async () => {
  const changed=fixture();
  changed.source.hash=async()=>({size:content.length+1,sha256:digest(content)});
  const changedResult=await run(changed);
  assert.equal(changedResult.status,'partial');
  assert.equal(changedResult.failure,'source_integrity_mismatch');
  assert.deepEqual(changed.writes,[]);

  for(const returned of [{size:content.length+1,sha256:digest(content)},
    {size:content.length,sha256:null}]) {
    const existing=fixture({existing:content});
    existing.destination.hash=async()=>returned;
    const result=await run(existing);
    assert.equal(result.status,'blocked');
    assert.equal(result.failure,'destination_conflict');
    assert.deepEqual(existing.writes,[]);
  }
});

test('whole-run execution deadline aborts adapter work and checkpoints a bounded failure', async () => {
  const f=fixture();
  f.source.hash=async(_item,signal)=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>
    reject(Object.assign(new Error('deadline'),{code:'request_cancelled'})),{once:true}));
  const result=await run({...f,maxDurationMs:10});
  assert.equal(result.status,'partial');
  assert.equal(result.failure,'migration_time_limit');
  assert.equal(f.journal.operations[item.occurrenceId].failure,'migration_time_limit');
  assert.deepEqual(f.writes,[]);
});

test('cancellation during read, transfer, destination write and checkpoint prevents further writes', async () => {
  for(const phase of ['read','transfer','write','checkpoint']) {
    const f=fixture();
    const controller=new AbortController();
    let signalStarted;
    let checkpointState;
    const started=new Promise(resolve=>{signalStarted=resolve;});
    const waitForAbort=signal=>new Promise(resolve=>{
      signalStarted();
      signal.addEventListener('abort',resolve,{once:true});
    });
    if(phase==='read') f.source.hash=async(_item,signal)=>{await waitForAbort(signal);signal.throwIfAborted();};
    if(phase==='transfer') f.source.transfer=async(_item,signal)=>{await waitForAbort(signal);signal.throwIfAborted();};
    if(phase==='write') f.destination.putIfAbsent=async(_key,_body,_size,signal)=>{
      await waitForAbort(signal);signal.throwIfAborted();
    };
    if(phase==='checkpoint') {
      let saves=0;
      f.checkpoint.save=async journal=>{
        if(++saves===2) await waitForAbort(controller.signal);
        checkpointState=structuredClone(journal);
      };
    }
    const promise=run({...f,signal:controller.signal});
    await started;
    controller.abort();
    const result=await promise;
    assert.equal(result.status,'cancelled',phase);
    assert.deepEqual(f.writes,[],phase);
    assert.equal((phase==='checkpoint'?checkpointState:f.journal).operations[item.occurrenceId].status,'in_progress',phase);
  }
});

test('uncertain conditional create is inspected on resume and never overwritten', async () => {
  const f=fixture();
  const put=f.destination.putIfAbsent;
  f.destination.putIfAbsent=async (...args)=>{await put(...args);throw Object.assign(new Error('response lost'),{code:'aws_unavailable'});};
  const interrupted=await run(f);
  assert.equal(interrupted.status,'partial');
  assert.equal(f.journal.operations[item.occurrenceId].status,'failed');
  f.destination.putIfAbsent=put;
  const resumed=await run(f);
  assert.equal(resumed.status,'ready_for_verification');
  assert.equal(f.writes.length,1);
});

test('audit and checkpoint failures stop before destination writes', async () => {
  const auditFailure=fixture();
  await assert.rejects(run({...auditFailure,audit:event=>{if(event==='migration_operation_started')throw new Error('audit unavailable');}}));
  assert.deepEqual(auditFailure.writes,[]);
  const checkpointFailure=fixture();
  const save=checkpointFailure.checkpoint.save;
  let saves=0;
  checkpointFailure.checkpoint.save=journal=>{if(++saves===2)throw Object.assign(new Error(),{code:'checkpoint_write_failed'});save(journal);};
  await assert.rejects(run(checkpointFailure),error=>error.code==='checkpoint_write_failed');
  assert.deepEqual(checkpointFailure.writes,[]);
});

test('unresolved manifest occurrences and scope changes are rejected before execution', async () => {
  const unresolved=fixture({rows:[{...item,operation:'unresolved',destinationKey:null}]});
  await assert.rejects(run(unresolved),error=>error.code==='migration_manifest_not_ready');
  const changed=fixture();
  await assert.rejects(run({...changed,scope:{...scope,destination:{...scope.destination,bucket:'other'}}}),
    error=>error.code==='migration_approval_prerequisite_unmet');
  assert.deepEqual(unresolved.writes,[]);
  assert.deepEqual(changed.writes,[]);
});
