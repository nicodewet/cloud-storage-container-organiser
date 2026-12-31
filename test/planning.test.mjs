import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fixture, overview } from './fixture.mjs';
import { zip } from './zip-fixture.mjs';

test('planning accounts for occurrences, blocks unsupported decisions and detects key collisions', async t => {
  const missionRoot = mkdtempSync(join(tmpdir(), 'planning-'));
  t.after(() => rmSync(missionRoot, {recursive:true,force:true}));
  const f = await fixture(t, {missionRoot,destination:'target-demo',calls:[overview,null],objectData:()=>Buffer.from('0123456789'),
    objects:[{name:'photos/a.jpg',size:10},{name:'backup/a.jpg',size:10},{name:'notes.txt',size:12}]});
  const {revision}=await f.reset();
  assert.equal((await f.post('/plan',{revision,updates:[]})).status,400);
  for (const path of ['/scan','/assess','/verify','/classify']) await (await f.post(path,{revision})).text();
  const initial=await (await f.post('/plan',{revision,updates:[]})).json();
  assert.equal(initial.totals.occurrences,3);
  assert.equal(initial.totals.preserve,3);
  assert.equal(initial.items[0].disposition,'preserve');
  const [a,b]=initial.items;
  const collision=await (await f.post('/plan',{revision,updates:[
    {id:a.id,destinationPath:'same/file.jpg'},{id:b.id,destinationPath:'SAME/file.jpg'}]})).json();
  assert.ok(collision.blockers.some(x=>x.code==='destination_key_conflicts'));
  assert.equal((await f.post('/plan',{revision,updates:[{id:a.id,disposition:'exclude-duplicate'}]})).status,200);
  assert.equal((await f.post('/plan',{revision,updates:[{id:'f'.repeat(64),destinationPath:'x'}]})).status,400);
  await f.post('/plan',{revision,updates:[{id:a.id,destinationPath:a.sourcePath},{id:b.id,destinationPath:b.sourcePath}]});
  const manifestResponse=await f.post('/manifest',{revision});
  assert.equal(manifestResponse.status,200,await manifestResponse.clone().text());
  const manifest=await manifestResponse.json();
  assert.equal(manifest.total,3);
  assert.match(manifest.digest,/^[a-f0-9]{64}$/);
  const repeat=await (await f.post('/manifest',{revision})).json();
  assert.equal(repeat.digest,manifest.digest);
  assert.equal(repeat.version,manifest.version);
  const canonical=await (await f.post('/manifest-canonical',{revision,digest:manifest.digest})).json();
  assert.equal(canonical.digest,manifest.digest);
  assert.equal(canonical.manifest.occurrences.length,3);
  const changed=await (await f.post('/plan',{revision,updates:[{id:b.id,destinationPath:'changed/path.jpg'}]})).json();
  assert.equal(changed.items.find(item=>item.id===b.id).destinationPath,'changed/path.jpg');
  assert.equal((await f.post('/manifest-page',{revision,digest:'0'.repeat(64),page:0})).status,409);
  assert.equal((await f.post('/manifest-page',{revision,digest:manifest.digest,page:0})).status,409);
  const replacement=await (await f.post('/manifest',{revision})).json();
  assert.notEqual(replacement.digest,manifest.digest);
  assert.equal(replacement.version,manifest.version+1);
  const missionDir=join(missionRoot,readdirSync(missionRoot).find(name=>name!=='') );
  writeFileSync(join(missionDir,`manifest-${replacement.version}`),'corrupt');
  assert.equal((await f.post('/manifest-page',{revision,digest:replacement.digest,page:0})).status,409);
  assert.equal(f.requests.length,3);
  assert.doesNotMatch(f.audit(),/photos\/a.jpg/);
});

test('manifest accounts archive directory entries as structure without copy operations', async t => {
  const missionRoot=mkdtempSync(join(tmpdir(),'manifest-zip-'));
  t.after(()=>rmSync(missionRoot,{recursive:true,force:true}));
  const nested=zip([{name:'inner.txt',body:'nested'}]);
  const payload=zip([{name:'folder/',body:''},{name:'folder/photo.jpg',body:'synthetic'},{name:'nested.zip',body:nested}]);
  const f=await fixture(t,{missionRoot,destination:'target-demo',calls:[overview,null],objects:[{name:'archive.zip',size:payload.length}],objectData:()=>payload});
  const {revision}=await f.reset();
  for(const path of ['/scan','/assess','/archives','/verify','/classify']) await (await f.post(path,{revision})).text();
  const plan=await (await f.post('/plan',{revision,updates:[]})).json();
  assert.equal(plan.ready,true,JSON.stringify(plan.blockers));
  const response=await f.post('/manifest',{revision});
  assert.equal(response.status,200,await response.clone().text());
  const manifest=await response.json();
  assert.equal(manifest.totals.logicalOccurrences,4);
  assert.equal(manifest.totals.directories,1);
  assert.equal(manifest.totals.archiveContainers,1);
  assert.ok(manifest.items.some(item=>item.operation==='directory_structure'));
  assert.ok(manifest.items.some(item=>item.operation==='source_archive_container'));
  assert.equal(manifest.roots[0].role,'source-container');
});

test('manifest review is blocked after restart until saved source evidence is rechecked', async t => {
  const missionRoot=mkdtempSync(join(tmpdir(),'manifest-recheck-'));
  t.after(()=>rmSync(missionRoot,{recursive:true,force:true}));
  const options={missionRoot,destination:'target-demo',calls:[overview,null],objects:[{name:'notes.txt',size:12}]};
  const first=await fixture(t,options); const {revision}=await first.reset();
  for(const path of ['/scan','/assess','/verify','/classify']) await (await first.post(path,{revision})).text();
  const plan=await (await first.post('/plan',{revision,updates:[]})).json();
  assert.equal(plan.ready,true);
  const manifest=await (await first.post('/manifest',{revision})).json();
  await first.shutdown();
  const resumed=await fixture(t,options); const next=await resumed.reset();
  assert.equal((await resumed.post('/manifest-page',{revision:next.revision,digest:manifest.digest,page:0})).status,409);
});

test('manifest unnecessary-file exclusion carries its deterministic rule evidence', async t => {
  const missionRoot=mkdtempSync(join(tmpdir(),'manifest-exclusion-'));
  t.after(()=>rmSync(missionRoot,{recursive:true,force:true}));
  const f=await fixture(t,{missionRoot,destination:'target-demo',calls:[overview,null],objects:[{name:'.DS_Store',size:6148}]});
  const {revision}=await f.reset();
  for(const path of ['/scan','/assess','/verify','/classify']) await (await f.post(path,{revision})).text();
  const plan=await (await f.post('/plan',{revision,updates:[]})).json();
  const file=plan.items[0];
  const changed=await (await f.post('/plan',{revision,updates:[{id:file.id,disposition:'exclude-unnecessary'}]})).json();
  assert.equal(changed.ready,true,JSON.stringify(changed.blockers));
  const manifest=await (await f.post('/manifest',{revision})).json();
  const canonical=await (await f.post('/manifest-canonical',{revision,digest:manifest.digest})).json();
  const excluded=canonical.manifest.occurrences.find(item=>item.occurrenceId===file.id);
  assert.equal(excluded.operation,'exclude_classified_unnecessary');
  assert.deepEqual(excluded.evidence.at(-1),{kind:'deterministic-classification',rule:'finder'});
});

test('complete unresolved plan generates reviewable manifest but remains blocked from approval', async t => {
  const missionRoot=mkdtempSync(join(tmpdir(),'manifest-unresolved-'));
  t.after(()=>rmSync(missionRoot,{recursive:true,force:true}));
  const f=await fixture(t,{missionRoot,destination:'target-demo',calls:[overview,null],objects:[{name:'notes.txt',size:12}]});
  const {revision}=await f.reset();
  for(const path of ['/scan','/assess','/verify','/classify']) await (await f.post(path,{revision})).text();
  const initial=await (await f.post('/plan',{revision,updates:[]})).json();
  const plan=await (await f.post('/plan',{revision,updates:[{id:initial.items[0].id,disposition:'unresolved'}]})).json();
  assert.equal(plan.complete,true);
  assert.equal(plan.ready,false);
  assert.equal(plan.manifestEligible,true);
  const manifest=await (await f.post('/manifest',{revision})).json();
  assert.equal(manifest.readyForApproval,false,JSON.stringify(manifest));
  assert.equal(manifest.totals.unresolved,1);
  const canonical=await (await f.post('/manifest-canonical',{revision,digest:manifest.digest})).json();
  assert.equal(canonical.manifest.occurrences[0].operation,'unresolved');
  const resumed=await f.reset();
  assert.equal(resumed.mission.next,'manifest_blocked');
});

test('unreadable nested archive is an unresolved manifest occurrence with its failure reason', async t => {
  const missionRoot=mkdtempSync(join(tmpdir(),'manifest-gap-'));
  t.after(()=>rmSync(missionRoot,{recursive:true,force:true}));
  const payload=zip([{name:'nested.rar',body:'not an archive'}]);
  const f=await fixture(t,{missionRoot,destination:'target-demo',calls:[overview,null],objects:[{name:'backup.zip',size:payload.length}],objectData:()=>payload});
  const {revision}=await f.reset();
  for(const path of ['/scan','/assess','/archives','/formats','/verify','/classify']) await (await f.post(path,{revision})).text();
  const plan=await (await f.post('/plan',{revision,updates:[]})).json();
  assert.equal(plan.complete,true,JSON.stringify(plan.blockers));
  assert.equal(plan.ready,false);
  assert.equal(plan.manifestEligible,true,JSON.stringify(plan.blockers));
  const manifest=await (await f.post('/manifest',{revision})).json();
  const entry=manifest.items.find(item=>item.operation==='unresolved');
  assert.ok(entry);
  assert.equal(entry.unresolvedReason,'unsupported_archive');
  assert.equal(manifest.readyForApproval,false);
});
