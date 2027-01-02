import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { fixture, overview } from './fixture.mjs';

const bytes = Buffer.from('synthetic migration payload');
const sha256 = createHash('sha256').update(bytes).digest('hex');

test('authenticated browser starts approved migration and reports durable execution checkpoints', async t => {
  const missionRoot = mkdtempSync(join(tmpdir(), 'migration-web-'));
  t.after(() => rmSync(missionRoot, { recursive:true, force:true }));
  const objects = new Map();
  const writes = [];
  const migrationAdapters = {
    source: {
      async hash(item) { return { size:item.expandedSize, sha256 }; },
      async transfer(item, signal, put) {
        signal.throwIfAborted();
        await put(Readable.from([bytes]));
        return { size:bytes.length, sha256 };
      },
    },
    destination: {
      async inspect(key) { return objects.has(key) ? { size:objects.get(key).length } : null; },
      async hash(key) { return { size:objects.get(key).length, sha256:createHash('sha256').update(objects.get(key)).digest('hex') }; },
      async putIfAbsent(key, body) {
        const chunks=[];
        for await (const chunk of body) chunks.push(chunk);
        assert.equal(objects.has(key), false);
        objects.set(key, Buffer.concat(chunks));
        writes.push(key);
      },
    },
  };
  const f = await fixture(t, { missionRoot, destination:'target-demo', migrationAdapters,
    calls:[overview,null], objects:[{name:'notes.txt',size:bytes.length}] });
  const { revision } = await f.reset();
  for (const path of ['/scan','/assess','/verify','/classify']) await (await f.post(path,{revision})).text();
  const plan = await (await f.post('/plan',{revision,updates:[]})).json();
  assert.equal(plan.ready,true,JSON.stringify(plan.blockers));
  const manifest = await (await f.post('/manifest',{revision})).json();
  assert.equal((await f.post('/approve',{revision,digest:manifest.digest})).status,200);
  assert.equal((await f.post('/migration-start',{revision:revision+1,digest:manifest.digest})).status,409);
  assert.equal(writes.length,0);
  assert.equal((await f.post('/migration-start',{revision,digest:manifest.digest})).status,202);
  let state;
  for (let i=0;i<50;i++) {
    const response=await f.post('/migration-status',{revision});
    const body=await response.text();
    assert.ok(body,`empty migration status response: ${f.audit()}`);
    state = JSON.parse(body);
    if (state.status !== 'running') break;
    await new Promise(resolve => setTimeout(resolve,10));
  }
  assert.equal(state.status,'ready_for_verification',JSON.stringify(state));
  assert.equal(state.counts.completed,1);
  assert.equal(writes.length,1);
  assert.ok(state.mission.migration);
  assert.match(f.audit(),/migration_started/);
  assert.match(f.audit(),/migration_run_finished/);

  await f.shutdown();
  const resumed=await fixture(t,{missionRoot,destination:'target-demo',migrationAdapters,
    calls:[overview,null],objects:[{name:'notes.txt',size:bytes.length}]});
  const reopened=await resumed.reset();
  assert.equal(reopened.mission.next,'approval_recheck');
  assert.equal((await resumed.post('/migration-start',{revision:reopened.revision,digest:manifest.digest})).status,409);
  await (await resumed.post('/recheck',{revision:reopened.revision})).text();
  const checked=await (await resumed.post('/migration-status',{revision:reopened.revision})).json();
  assert.equal(checked.status,'ready_for_verification');
  assert.equal(checked.counts.completed,1);
  assert.equal((await resumed.post('/migration-start',{revision:reopened.revision,digest:manifest.digest})).status,202);
  let resumedState;
  for (let i=0;i<50;i++) {
    resumedState=await (await resumed.post('/migration-status',{revision:reopened.revision})).json();
    if(resumedState.status!=='running') break;
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert.equal(resumedState.status,'ready_for_verification');
  assert.equal(writes.length,1);
});

test('browser pause and cancel stop dispatch; resume reuses the checksummed operation journal', async t => {
  const missionRoot=mkdtempSync(join(tmpdir(),'migration-stop-'));
  t.after(()=>rmSync(missionRoot,{recursive:true,force:true}));
  let hashCalls=0;
  const started=[];
  const writes=[];
  const object=new Map();
  const migrationAdapters={
    source:{
      async hash(item,signal){
        hashCalls++;
        if(hashCalls<=2){
          let signalStarted;
          const began=new Promise(resolve=>{signalStarted=resolve;});
          started.push(began);
          signalStarted();
          await new Promise((resolve,reject)=>signal.addEventListener('abort',()=>{
            try{signal.throwIfAborted();resolve();}catch(error){reject(error);}
          },{once:true}));
        }
        return {size:item.expandedSize,sha256};
      },
      async transfer(item,signal,put){await put(Readable.from([bytes]));return {size:bytes.length,sha256};},
    },
    destination:{
      async inspect(key){return object.has(key)?{size:object.get(key).length}:null;},
      async hash(key){return {size:object.get(key).length,sha256:createHash('sha256').update(object.get(key)).digest('hex')};},
      async putIfAbsent(key,body){const chunks=[];for await(const chunk of body)chunks.push(chunk);object.set(key,Buffer.concat(chunks));writes.push(key);},
    },
  };
  const f=await fixture(t,{missionRoot,destination:'target-demo',migrationAdapters,calls:[overview,null],
    objects:[{name:'notes.txt',size:bytes.length}]});
  const {revision}=await f.reset();
  for(const path of ['/scan','/assess','/verify','/classify']) await (await f.post(path,{revision})).text();
  const plan=await (await f.post('/plan',{revision,updates:[]})).json();
  assert.equal(plan.ready,true,JSON.stringify(plan.blockers));
  const manifest=await (await f.post('/manifest',{revision})).json();
  await f.post('/approve',{revision,digest:manifest.digest});
  const waitFor=async expected=>{
    let state;
    for(let i=0;i<100;i++){
      state=await (await f.post('/migration-status',{revision})).json();
      if(state.status===expected)return state;
      await new Promise(resolve=>setTimeout(resolve,10));
    }
    assert.fail(`migration did not reach ${expected}: ${JSON.stringify(state)}`);
  };
  await f.post('/migration-start',{revision,digest:manifest.digest});
  await started[0];
  assert.equal((await f.post('/migration-pause',{revision})).status,204);
  assert.equal((await waitFor('paused')).counts.inProgress,1);
  assert.deepEqual(writes,[]);
  await f.post('/migration-start',{revision,digest:manifest.digest});
  await started[1];
  assert.equal((await f.post('/migration-cancel',{revision})).status,204);
  assert.equal((await waitFor('cancelled')).counts.inProgress,1);
  assert.deepEqual(writes,[]);
  await f.post('/migration-start',{revision,digest:manifest.digest});
  assert.equal((await waitFor('ready_for_verification')).counts.completed,1);
  assert.equal(writes.length,1);
});

test('authenticated browser reconciles destination and exposes verified completion', async t => {
  const missionRoot=mkdtempSync(join(tmpdir(),'reconciliation-web-'));
  t.after(()=>rmSync(missionRoot,{recursive:true,force:true}));
  const objects=new Map();
  const migrationAdapters={
    source:{async hash(item){return {size:item.expandedSize,sha256};},async transfer(item,signal,put){await put(Readable.from([bytes]));return {size:bytes.length,sha256};}},
    destination:{async inspect(key){return objects.has(key)?{size:objects.get(key).length}:null;},
      async hash(key){return {size:objects.get(key).length,sha256:createHash('sha256').update(objects.get(key)).digest('hex')};},
      async putIfAbsent(key,body){const chunks=[];for await(const chunk of body)chunks.push(chunk);objects.set(key,Buffer.concat(chunks));}},
  };
  const reconciliationStarted=[];
  let reconciliationLists=0;
  const reconciliationAdapter={async list(signal){
    reconciliationLists++;
    if(reconciliationLists<=2){let started;const began=new Promise(resolve=>{started=resolve;});reconciliationStarted.push(began);started();
      await new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));}
    return [...objects].map(([key,value])=>({key,size:value.length,etag:'"synthetic"'}));},
    async hash(key){const value=objects.get(key);return {size:value.length,sha256:createHash('sha256').update(value).digest('hex')};}};
  const f=await fixture(t,{missionRoot,destination:'target-demo',migrationAdapters,reconciliationAdapter,
    calls:[overview,null],objects:[{name:'notes.txt',size:bytes.length}]});
  const {revision}=await f.reset();
  for(const path of ['/scan','/assess','/verify','/classify']) await (await f.post(path,{revision})).text();
  const plan=await (await f.post('/plan',{revision,updates:[]})).json();
  assert.equal(plan.ready,true,JSON.stringify(plan.blockers));
  const manifest=await (await f.post('/manifest',{revision})).json();
  await f.post('/approve',{revision,digest:manifest.digest});
  await f.post('/migration-start',{revision,digest:manifest.digest});
  const waitFor=async(path,expected)=>{let state;for(let i=0;i<100;i++){state=await (await f.post(path,{revision})).json();if(state.status===expected)return state;await new Promise(resolve=>setTimeout(resolve,10));}assert.fail(`did not reach ${expected}: ${JSON.stringify(state)}`);};
  await waitFor('/migration-status','ready_for_verification');
  assert.equal((await f.post('/reconciliation-start',{revision:revision+'stale',digest:manifest.digest})).status,409);
  assert.equal((await f.post('/reconciliation-start',{revision,digest:manifest.digest})).status,202);
  await reconciliationStarted[0];
  assert.equal((await f.post('/reconciliation-pause',{revision})).status,204);
  assert.equal((await waitFor('/reconciliation-status','paused')).counts.pending,1);
  assert.equal((await f.post('/reconciliation-start',{revision,digest:manifest.digest})).status,202);
  await reconciliationStarted[1];
  assert.equal((await f.post('/reconciliation-cancel',{revision})).status,204);
  assert.equal((await waitFor('/reconciliation-status','cancelled')).counts.pending,1);
  assert.equal((await f.post('/reconciliation-start',{revision,digest:manifest.digest})).status,202);
  const result=await waitFor('/reconciliation-status','complete');
  assert.equal(result.result.success,true);
  assert.equal(result.result.destinationObjectCount,1);
  assert.equal(result.mission.next,'complete');
  assert.match(f.audit(),/reconciliation_run_finished/);
  await f.shutdown();
  const resumed=await fixture(t,{missionRoot,destination:'target-demo',migrationAdapters,reconciliationAdapter,
    calls:[overview,null],objects:[{name:'notes.txt',size:bytes.length}]});
  const reopened=await resumed.reset();
  assert.equal(reopened.mission.next,'approval_recheck');
  assert.equal((await resumed.post('/reconciliation-start',{revision:reopened.revision,digest:manifest.digest})).status,409);
  await (await resumed.post('/recheck',{revision:reopened.revision})).text();
  const afterCheck=await (await resumed.post('/new',{})).json();
  assert.equal(afterCheck.mission.next,'reconcile');
  assert.equal((await resumed.post('/reconciliation-start',{revision:afterCheck.revision,digest:manifest.digest})).status,202);
  let repeated;
  for(let i=0;i<100;i++) {
    repeated=await (await resumed.post('/reconciliation-status',{revision:afterCheck.revision})).json();
    if(repeated.status==='complete')break;
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert.equal(repeated.status,'complete',JSON.stringify(repeated));
  assert.equal(repeated.result.success,true);
});
