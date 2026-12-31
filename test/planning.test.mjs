import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fixture, overview } from './fixture.mjs';
import { zip } from './zip-fixture.mjs';
import { validatePlanningSuggestion } from '../src/planning.mjs';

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
  assert.equal(initial.estimates.cost.available,true);
  assert.deepEqual(initial.estimates.cost.assumptions && {
    sourceReadBytes:initial.estimates.cost.assumptions.sourceReadBytes,
    sourceGetRequests:initial.estimates.cost.assumptions.sourceGetRequests,
    destinationPutRequests:initial.estimates.cost.assumptions.destinationPutRequests
  },{sourceReadBytes:32,sourceGetRequests:3,destinationPutRequests:3});
  assert.ok(initial.estimates.cost.oneTimeMigrationUsd > 0);
  assert.ok(initial.estimates.cost.destinationStorageUsdPerMonth > 0);
  const [a,b]=initial.items;
  const collision=await (await f.post('/plan',{revision,updates:[
    {id:a.id,destinationPath:'same/file.jpg'},{id:b.id,destinationPath:'SAME/file.jpg'}]})).json();
  assert.ok(collision.blockers.some(x=>x.code==='destination_key_conflicts'));
  assert.equal((await f.post('/manifest',{revision})).status,409);
  assert.equal((await f.post('/approve',{revision,digest:'a'.repeat(64)})).status,409);
  assert.equal((await f.post('/plan',{revision,updates:[{id:a.id,disposition:'exclude-duplicate'}]})).status,200);
  assert.equal((await f.post('/plan',{revision,updates:[{id:'f'.repeat(64),destinationPath:'x'}]})).status,400);
  await f.post('/plan',{revision,updates:[{id:a.id,destinationPath:a.sourcePath},{id:b.id,destinationPath:b.sourcePath}]});
  const manifestResponse=await f.post('/manifest',{revision});
  assert.equal(manifestResponse.status,200,await manifestResponse.clone().text());
  const manifest=await manifestResponse.json();
  assert.equal(manifest.total,3);
  assert.equal(manifest.estimates.cost.available,true);
  assert.equal(manifest.estimates.cost.assumptions.sourceReadBytes,22);
  assert.equal(manifest.estimates.cost.assumptions.sourceGetRequests,2);
  assert.equal(manifest.estimates.cost.assumptions.destinationPutRequests,2);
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
  assert.equal((await f.post('/approve',{revision,digest:replacement.digest})).status,409);
  assert.equal(f.requests.length,3);
  assert.doesNotMatch(f.audit(),/photos\/a.jpg/);
});

test('planning reports the next required evidence step and stays unready', async t => {
  const missionRoot=mkdtempSync(join(tmpdir(),'planning-prerequisites-'));
  t.after(()=>rmSync(missionRoot,{recursive:true,force:true}));
  const payload=zip([{name:'inside.txt',body:'synthetic'}]);
  const f=await fixture(t,{missionRoot,destination:'target-demo',calls:[overview,null],
    objects:[{name:'notes.txt',size:12},{name:'backup.zip',size:payload.length},{name:'broken.rar',size:9}],
    objectData:path=>path.endsWith('backup.zip')?payload:Buffer.from('synthetic')});
  const {revision}=await f.reset();
  assert.equal((await f.post('/plan',{revision,updates:[]})).status,400);
  await (await f.post('/scan',{revision})).text();
  let plan=await (await f.post('/plan',{revision,updates:[]})).json();
  assert.equal(plan.ready,false);
  assert.ok(plan.blockers.some(row=>row.code==='assessment_missing'));
  assert.ok(plan.blockers.some(row=>row.code==='zip_inspection_incomplete'));
  assert.ok(plan.blockers.some(row=>row.code==='additional_archive_inspection_incomplete'));
  assert.ok(plan.blockers.some(row=>row.code==='duplicate_verification_missing'));
  await (await f.post('/assess',{revision})).text();
  plan=await (await f.post('/plan',{revision,updates:[]})).json();
  assert.ok(plan.blockers.some(row=>row.code==='zip_inspection_incomplete'));
  assert.ok(plan.blockers.some(row=>row.code==='additional_archive_inspection_incomplete'));
  assert.ok(plan.blockers.some(row=>row.code==='duplicate_verification_missing'));
  await (await f.post('/archives',{revision})).text();
  plan=await (await f.post('/plan',{revision,updates:[]})).json();
  assert.ok(!plan.blockers.some(row=>row.code==='zip_inspection_incomplete'));
  assert.ok(plan.blockers.some(row=>row.code==='additional_archive_inspection_incomplete'));
  await (await f.post('/formats',{revision})).text();
  await (await f.post('/verify',{revision})).text();
  plan=await (await f.post('/plan',{revision,updates:[]})).json();
  assert.ok(plan.blockers.some(row=>row.code==='classification_missing'));
  await (await f.post('/classify',{revision})).text();
  plan=await (await f.post('/plan',{revision,updates:[]})).json();
  assert.equal(plan.complete,true);
  assert.equal(plan.ready,false);
  assert.equal(plan.manifestEligible,true);
});

test('agent suggestions are validated, persisted separately and use contextual answers on refinement', async t => {
  const missionRoot=mkdtempSync(join(tmpdir(),'planning-agent-'));
  t.after(()=>rmSync(missionRoot,{recursive:true,force:true}));
  let occurrenceId;
  const suggestion=call=>call>=5 ? JSON.stringify({folders:[],mappings:[{id:occurrenceId,destinationPath:'x',rationale:'bad',disposition:'exclude-duplicate'}],questions:[]}) : JSON.stringify({folders:[{path:'projects/alpha',rationale:'The source path groups this occurrence under a project.',occurrenceIds:[occurrenceId]}],
    mappings:[{id:occurrenceId,destinationPath:'projects/alpha/notes.txt',rationale:'Preserve the source occurrence under the proposed project folder.'}],
    questions:[{id:'project-purpose',question:'Should alpha be grouped with the other project material?',why:'This determines whether the target uses a shared project folder.',occurrenceIds:[occurrenceId]}]});
  const f=await fixture(t,{missionRoot,destination:'target-demo',calls:[overview,null],reply:suggestion,objects:[{name:'alpha/notes.txt',size:12}]});
  const {revision}=await f.reset();
  for(const path of ['/scan','/assess','/verify','/classify']) await (await f.post(path,{revision})).text();
  const initial=await (await f.post('/plan',{revision,updates:[]})).json();
  occurrenceId=initial.items[0].id;
  const response=await f.post('/plan-suggest',{revision,page:0});
  assert.equal(response.status,200,await response.clone().text());
  const events=(await response.text()).trim().split('\n').map(line=>JSON.parse(line));
  const saved=events.find(event=>event.planning)?.planning;
  assert.equal(saved.suggestion.pages[0].mappings[0].id,initial.items[0].id);
  assert.equal(saved.items[initial.items[0].id].disposition,'preserve');
  assert.ok(saved.blockers.some(row=>row.code==='planning_questions_unresolved'));
  assert.equal(saved.ready,false);
  assert.equal(saved.manifestEligible,true);
  const questionManifest=await f.post('/manifest',{revision});
  assert.equal(questionManifest.status,200,await questionManifest.clone().text());
  const questionDigest=(await questionManifest.json()).digest;
  assert.equal((await f.post('/approve',{revision,digest:questionDigest})).status,409);
  assert.ok(f.bodies.at(-1).includes('alpha/notes.txt'));
  const answered=await f.post('/planning-answer',{revision,questionId:'p0-project-purpose',answer:'Keep it separate under alpha.'});
  assert.equal(answered.status,204,await answered.clone().text());
  const context=await (await f.post('/plan',{revision,updates:[]})).json();
  assert.equal(context.suggestion,null);
  assert.equal(context.ready,true);
  assert.equal(context.userContext[0].source,'user-provided-planning-context');
  assert.equal(context.userContext[0].answer,'Keep it separate under alpha.');
  await (await f.post('/plan-suggest',{revision,page:0})).text();
  assert.ok(f.bodies.at(-1).includes('Keep it separate under alpha.'));
  const rejected=(await f.post('/plan-suggest',{revision,page:0})).text();
  const rejectedEvents=(await rejected).trim().split('\n').map(line=>JSON.parse(line));
  assert.ok(rejectedEvents.some(event=>event.reason==='invalid_planning_suggestion'));
  assert.ok(!rejectedEvents.some(event=>event.planning));
  const stillSaved=await (await f.post('/plan',{revision,updates:[]})).json();
  assert.equal(stillSaved.suggestion.pages[0].mappings[0].destinationPath,'projects/alpha/notes.txt');
  assert.equal(stillSaved.userContext[0].answer,'Keep it separate under alpha.');
  const unsafe=JSON.stringify({folders:[],mappings:[{id:initial.items[0].id,destinationPath:'x',rationale:'x',disposition:'exclude-duplicate'}],questions:[]});
  assert.throws(()=>validatePlanningSuggestion(initial,unsafe),error=>error.code==='invalid_planning_suggestion');
});

test('every occurrence can be edited and agent suggestions are scoped to each 100-item page', async t => {
  const missionRoot=mkdtempSync(join(tmpdir(),'planning-pages-'));
  t.after(()=>rmSync(missionRoot,{recursive:true,force:true}));
  const emptySuggestion=JSON.stringify({folders:[],mappings:[],questions:[]});
  const f=await fixture(t,{missionRoot,destination:'target-demo',calls:[overview,null],reply:emptySuggestion,
    objects:Array.from({length:101},(_,index)=>({name:`records/item-${String(index).padStart(3,'0')}.txt`,size:index+1}))});
  const {revision}=await f.reset();
  for(const path of ['/scan','/assess','/verify','/classify']) await (await f.post(path,{revision})).text();
  const plan=await (await f.post('/plan',{revision,updates:[]})).json();
  assert.equal(plan.items.length,101);
  const secondPage=await f.post('/plan-suggest',{revision,page:1});
  assert.equal(secondPage.status,200,await secondPage.clone().text());
  const secondEvents=(await secondPage.text()).trim().split('\n').map(line=>JSON.parse(line));
  const saved=secondEvents.find(event=>event.planning).planning;
  assert.equal(saved.suggestion.pages[1].scopeCount,1);
  assert.equal(saved.suggestion.pageCount,2);
  assert.ok(JSON.parse(f.bodies.at(-1)).messages.some(message=>message.content?.includes('"page":1')));
  const last=plan.items.at(-1);
  const edited=await (await f.post('/plan',{revision,updates:[{id:last.id,destinationPath:'organized/last.txt'}]})).json();
  assert.equal(edited.items.at(-1).destinationPath,'organized/last.txt');
  assert.equal((await f.post('/plan-suggest',{revision,page:2})).status,400);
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

test('mixed planning inventory retains repeated, nested, packaged and unknown occurrences', async t => {
  const missionRoot=mkdtempSync(join(tmpdir(),'planning-mixed-'));
  t.after(()=>rmSync(missionRoot,{recursive:true,force:true}));
  const nested=zip([{name:'same.txt',body:'nested copy'}]);
  const payload=zip([{name:'a/same.txt',body:'first copy'},{name:'b/same.txt',body:'second copy'},
    {name:'paper.docx',body:'synthetic package'},{name:'inner.zip',body:nested}]);
  const f=await fixture(t,{missionRoot,destination:'target-demo',calls:[overview,null],
    objects:[{name:'loose.txt',size:9},{name:'unknown.mystery',size:7},{name:'backup-2020.zip',size:payload.length}],
    objectData:path=>path.endsWith('backup-2020.zip')?payload:Buffer.from('synthetic')});
  const {revision}=await f.reset();
  for(const path of ['/scan','/assess','/archives','/verify','/classify']) await (await f.post(path,{revision})).text();
  const plan=await (await f.post('/plan',{revision,updates:[]})).json();
  const paths=plan.items.map(item=>item.sourcePath);
  assert.ok(paths.includes('team/loose.txt'));
  assert.ok(paths.includes('team/unknown.mystery'));
  assert.ok(paths.includes('team/backup-2020.zip/a/same.txt'));
  assert.ok(paths.includes('team/backup-2020.zip/b/same.txt'));
  assert.ok(paths.includes('team/backup-2020.zip/paper.docx'));
  assert.ok(paths.includes('team/backup-2020.zip/inner.zip/same.txt'));
  assert.equal(paths.length,new Set(plan.items.map(item=>item.id)).size);
  const packaged=plan.items.find(item=>item.sourcePath.endsWith('/paper.docx'));
  assert.equal(packaged.archived,true);
  assert.equal(packaged.disposition,'extract-preserve');
  assert.equal(plan.complete,true);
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

test('validated planning and manifest state resume after an unchanged source recheck', async t => {
  const missionRoot=mkdtempSync(join(tmpdir(),'planning-restart-'));
  t.after(()=>rmSync(missionRoot,{recursive:true,force:true}));
  const options={missionRoot,destination:'target-demo',calls:[overview,null],objects:[{name:'notes.txt',size:12}]};
  const first=await fixture(t,options);
  const {revision}=await first.reset();
  for(const path of ['/scan','/assess','/verify','/classify']) await (await first.post(path,{revision})).text();
  const plan=await (await first.post('/plan',{revision,updates:[]})).json();
  const manifest=await (await first.post('/manifest',{revision})).json();
  await first.shutdown();

  const resumed=await fixture(t,options);
  const pending=await resumed.reset();
  assert.equal(pending.mission.recheck,true);
  assert.equal((await resumed.post('/manifest-page',{revision:pending.revision,digest:manifest.digest,page:0})).status,409);
  await (await resumed.post('/recheck',{revision:pending.revision})).text();
  const checked=await resumed.reset();
  assert.equal(checked.mission.next,'approval');
  assert.equal(checked.mission.planning.items[plan.items[0].id].destinationPath,plan.items[0].destinationPath);
  assert.equal(checked.mission.manifest.digest,manifest.digest);
  assert.equal((await resumed.post('/manifest-page',{revision:checked.revision,digest:manifest.digest,page:0})).status,200);
});

test('reclassification and rescan invalidate downstream planning and manifest state', async t => {
  const missionRoot=mkdtempSync(join(tmpdir(),'planning-invalidation-'));
  t.after(()=>rmSync(missionRoot,{recursive:true,force:true}));
  const f=await fixture(t,{missionRoot,destination:'target-demo',calls:[overview,null],objects:[{name:'notes.txt',size:12}]});
  const {revision}=await f.reset();
  for(const path of ['/scan','/assess','/verify','/classify']) await (await f.post(path,{revision})).text();
  const plan=await (await f.post('/plan',{revision,updates:[]})).json();
  const manifest=await (await f.post('/manifest',{revision})).json();
  assert.ok(plan.ready);
  const changed=await f.post('/classify',{revision});
  assert.equal(changed.status,200,await changed.clone().text());
  const events=(await changed.text()).trim().split('\n').map(line=>JSON.parse(line));
  const afterClassify=events.find(event=>event.mission)?.mission;
  assert.equal(afterClassify.planning,undefined);
  assert.equal(afterClassify.manifest,undefined);
  assert.equal((await f.post('/manifest-page',{revision,digest:manifest.digest,page:0})).status,409);
  const recreated=await (await f.post('/plan',{revision,updates:[]})).json();
  assert.equal(recreated.complete,true);
  const rescan=await f.post('/rescan',{revision});
  assert.equal(rescan.status,200);
  await rescan.text();
  const reset=await f.reset();
  assert.equal(reset.mission.planning,undefined);
  assert.equal(reset.mission.manifest,undefined);
});

test('retrying an unverified duplicate after manifest review invalidates the plan', async t => {
  const missionRoot=mkdtempSync(join(tmpdir(),'planning-duplicate-retry-'));
  t.after(()=>rmSync(missionRoot,{recursive:true,force:true}));
  const f=await fixture(t,{missionRoot,destination:'target-demo',retry:true,calls:[overview,null],
    objects:[{name:'one.txt',size:12},{name:'two.txt',size:12}]});
  const {revision}=await f.reset();
  for(const path of ['/scan','/assess','/verify','/classify']) await (await f.post(path,{revision})).text();
  const plan=await (await f.post('/plan',{revision,updates:[]})).json();
  assert.ok(plan.blockers.some(row=>row.code==='duplicate_candidates_unverified'));
  assert.equal(plan.manifestEligible,true);
  const manifest=await (await f.post('/manifest',{revision})).json();
  const response=await f.post('/verify',{revision});
  assert.equal(response.status,200,await response.clone().text());
  const events=(await response.text()).trim().split('\n').map(line=>JSON.parse(line));
  const afterRetry=events.find(event=>event.mission)?.mission;
  assert.equal(afterRetry.planning,undefined);
  assert.equal(afterRetry.manifest,undefined);
  assert.equal((await f.post('/manifest-page',{revision,digest:manifest.digest,page:0})).status,409);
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
  assert.equal(plan.estimates.cost.available,false);
  assert.match(plan.estimates.cost.reason,/Resolve remaining dispositions/);
  const manifest=await (await f.post('/manifest',{revision})).json();
  assert.equal(manifest.readyForApproval,false,JSON.stringify(manifest));
  assert.equal(manifest.totals.unresolved,1);
  assert.equal((await f.post('/approve',{revision,digest:manifest.digest})).status,409);
  const canonical=await (await f.post('/manifest-canonical',{revision,digest:manifest.digest})).json();
  assert.equal(canonical.manifest.occurrences[0].operation,'unresolved');
  const resumed=await f.reset();
  assert.equal(resumed.mission.next,'manifest_blocked');
});

test('explicit approval is bound to the current manifest and invalidated when the plan changes', async t => {
  const missionRoot=mkdtempSync(join(tmpdir(),'manifest-approval-'));
  t.after(()=>rmSync(missionRoot,{recursive:true,force:true}));
  const f=await fixture(t,{missionRoot,destination:'target-demo',calls:[overview,null],objects:[{name:'notes.txt',size:10}]});
  const {revision}=await f.reset();
  for(const path of ['/scan','/assess','/verify','/classify']) await (await f.post(path,{revision})).text();
  const plan=await (await f.post('/plan',{revision,updates:[]})).json();
  assert.equal(plan.ready,true,JSON.stringify(plan.blockers));
  const manifest=await (await f.post('/manifest',{revision})).json();
  assert.equal(manifest.readyForApproval,true);
  const requestsBeforeApproval=f.requests.length;
  const unauthenticated=await fetch(f.origin+'/approve',{method:'POST',headers:{origin:f.origin,'content-type':'application/json'},
    body:JSON.stringify({revision,digest:manifest.digest})});
  assert.equal(unauthenticated.status,403);
  assert.equal((await f.post('/approve',{revision:'stale',digest:manifest.digest})).status,409);
  assert.equal((await f.post('/approve',{revision,digest:'0'.repeat(64)})).status,409);
  assert.equal((await f.post('/approve',{revision,digest:manifest.digest,statement:'I approve'})).status,409);
  const declined=await (await f.post('/decline',{revision,digest:manifest.digest})).json();
  assert.equal(declined.declined,true);
  assert.equal(declined.mission.next,'approval');
  const response=await f.post('/approve',{revision,digest:manifest.digest});
  assert.equal(response.status,200,await response.clone().text());
  const result=await response.json();
  assert.equal(result.approval.manifestDigest,manifest.digest);
  assert.equal(result.approval.manifestVersion,manifest.version);
  assert.equal(result.approval.schemaVersion,manifest.schemaVersion);
  assert.ok(Number.isFinite(Date.parse(result.approval.approvedAt)));
  assert.match(result.approval.planDigest,/^[a-f0-9]{64}$/);
  assert.equal(result.approval.scope.source.bucket,'demo-bucket');
  assert.equal(result.approval.scope.destination.bucket,'target-demo');
  assert.equal(result.mission.next,'approved');
  assert.match(f.audit(),/migration_approval_granted/);
  assert.equal((await f.post('/approve',{revision,digest:manifest.digest,scope:{bucket:'attacker'}})).status,409);
  const repeated=await Promise.all([f.post('/approve',{revision,digest:manifest.digest}),f.post('/approve',{revision,digest:manifest.digest})]);
  for(const reply of repeated) assert.equal((await reply.json()).approval.id,result.approval.id);
  assert.equal(f.requests.length,requestsBeforeApproval);
  await Promise.all([f.post('/approve',{revision,digest:manifest.digest}),f.post('/decline',{revision,digest:manifest.digest})]);
  const raced=await f.reset();
  assert.ok(['approved','invalidated'].includes(raced.mission.approval.status));
  const missionDir=join(missionRoot,readdirSync(missionRoot)[0]);
  assert.equal(readdirSync(missionDir).filter(name=>name.startsWith('approval-')).length,1);
  const changed=await (await f.post('/plan',{revision:raced.revision,updates:[{id:plan.items[0].id,destinationPath:'renamed.txt'}]})).json();
  assert.equal(changed.ready,true);
  const resumed=await f.reset();
  assert.equal(resumed.mission.approval.status,'invalidated');
  assert.ok(['plan_changed','user_declined'].includes(resumed.mission.approval.reason));
  assert.equal(resumed.mission.next,'manifest');
  assert.match(f.audit(),/migration_approval_invalidated/);
  assert.equal((await f.post('/approve',{revision:resumed.revision,digest:manifest.digest})).status,409);
  const differentScope=await fixture(t,{missionRoot,destination:'other-target',calls:[overview,null],objects:[{name:'notes.txt',size:10}]});
  const isolated=await differentScope.reset();
  assert.equal(isolated.mission.approval,undefined);
});

test('approval survives restart only after the saved source passes its recheck', async t => {
  const missionRoot=mkdtempSync(join(tmpdir(),'manifest-approval-restart-'));
  t.after(()=>rmSync(missionRoot,{recursive:true,force:true}));
  const options={missionRoot,destination:'target-demo',calls:[overview,null],objects:[{name:'notes.txt',size:10}]};
  const first=await fixture(t,options);
  const {revision}=await first.reset();
  for(const path of ['/scan','/assess','/verify','/classify']) await (await first.post(path,{revision})).text();
  await (await first.post('/plan',{revision,updates:[]})).json();
  const manifest=await (await first.post('/manifest',{revision})).json();
  const approved=await (await first.post('/approve',{revision,digest:manifest.digest})).json();
  await first.shutdown();

  const resumedApp=await fixture(t,options);
  const resumed=await resumedApp.reset();
  assert.equal(resumed.mission.approval.status,'requires_recheck');
  assert.equal(resumed.mission.next,'approval_recheck');
  assert.equal((await resumedApp.post('/approve',{revision:resumed.revision,digest:manifest.digest})).status,409);
  const modelCalls=resumedApp.bodies.length;
  await (await resumedApp.post('/recheck',{revision:resumed.revision})).text();
  assert.equal(resumedApp.bodies.length,modelCalls);
  const checked=await resumedApp.reset();
  assert.equal(checked.mission.approval.status,'approved');
  assert.equal(checked.mission.next,'approved');
  const repeated=await (await resumedApp.post('/approve',{revision:checked.revision,digest:manifest.digest})).json();
  assert.equal(repeated.approval.id,approved.approval.id);
});

test('corrupt private approval evidence is invalidated after source recheck', async t => {
  const missionRoot=mkdtempSync(join(tmpdir(),'manifest-approval-corrupt-'));
  t.after(()=>rmSync(missionRoot,{recursive:true,force:true}));
  const options={missionRoot,destination:'target-demo',calls:[overview,null],objects:[{name:'notes.txt',size:10}]};
  const first=await fixture(t,options);
  const {revision}=await first.reset();
  for(const path of ['/scan','/assess','/verify','/classify']) await (await first.post(path,{revision})).text();
  await (await first.post('/plan',{revision,updates:[]})).json();
  const manifest=await (await first.post('/manifest',{revision})).json();
  const approved=await (await first.post('/approve',{revision,digest:manifest.digest})).json();
  const missionDir=join(missionRoot,readdirSync(missionRoot)[0]);
  writeFileSync(join(missionDir,`approval-${approved.approval.id}`),'corrupt');
  await first.shutdown();

  const resumedApp=await fixture(t,options);
  const resumed=await resumedApp.reset();
  await (await resumedApp.post('/recheck',{revision:resumed.revision})).text();
  const checked=await resumedApp.reset();
  assert.equal(checked.mission.approval.status,'invalidated');
  assert.equal(checked.mission.approval.reason,'approval_evidence_corrupt');
  assert.equal(checked.mission.next,'approval');
});

test('source changes invalidate an approval before SPEC-011 can consume it', async t => {
  const missionRoot=mkdtempSync(join(tmpdir(),'manifest-approval-source-change-'));
  t.after(()=>rmSync(missionRoot,{recursive:true,force:true}));
  const options={missionRoot,destination:'target-demo',calls:[overview,null],objects:[{name:'notes.txt',size:10}]};
  const first=await fixture(t,options);
  const {revision}=await first.reset();
  for(const path of ['/scan','/assess','/verify','/classify']) await (await first.post(path,{revision})).text();
  await (await first.post('/plan',{revision,updates:[]})).json();
  const manifest=await (await first.post('/manifest',{revision})).json();
  await first.post('/approve',{revision,digest:manifest.digest});
  await first.shutdown();

  const changedSource=await fixture(t,{...options,objects:[{name:'renamed.txt',size:10}]});
  const resumed=await changedSource.reset();
  await (await changedSource.post('/recheck',{revision:resumed.revision})).text();
  const after=await changedSource.reset();
  assert.equal(after.mission.approval.status,'invalidated');
  assert.equal(after.mission.approval.reason,'source_changed');
  assert.equal(after.mission.stale,true);
  assert.equal(after.mission.planning,undefined);
  assert.equal(after.mission.manifest,undefined);
  assert.equal((await changedSource.post('/approve',{revision:after.revision,digest:manifest.digest})).status,409);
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
  const retried=await f.post('/formats',{revision});
  assert.equal(retried.status,200,await retried.clone().text());
  const events=(await retried.text()).trim().split('\n').map(line=>JSON.parse(line));
  const afterRetry=events.find(event=>event.mission)?.mission;
  assert.equal(afterRetry.planning,undefined);
  assert.equal(afterRetry.manifest,undefined);
  assert.equal((await f.post('/manifest-page',{revision,digest:manifest.digest,page:0})).status,409);
});
