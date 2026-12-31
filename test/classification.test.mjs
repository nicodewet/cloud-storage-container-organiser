import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { classify, decide, validRules } from '../src/classification.mjs';
import { fixture, overview } from './fixture.mjs';

test('cache matches require supporting size evidence and metadata always takes priority', () => {
  assert.deepEqual(decide('.DS_Store',6148), ['system','finder']);
  assert.deepEqual(decide('Thumbs.db',2048), ['system','thumbs']);
  for (const name of ['.DS_Store','Thumbs.db','draft.tmp','~$document'])
    assert.equal(decide(name,1)[0], 'review');
  for (const name of ['._Thumbs.db','photo.AAE','pic.xmp.tmp','info.json.bak','desktop.ini','clip.srt'])
    assert.equal(decide(name,0,[])[0], 'protected');
  assert.equal(decide('.private',42)[0], 'other');
  assert.equal(decide('Thumbs.db',2048,['finder'])[0], 'other');
  assert.equal(decide('draft.tmp',1,['empty'])[0], 'other');
  assert.equal(decide('photo.xmp.bak',0)[0], 'protected');
  assert.equal(decide('.DS_Store',6148,[])[0], 'other');
  assert.equal(decide('empty',0)[0], 'review');
  assert.equal(validRules(['finder','finder']), false);
});

test('repeated paths inside ZIPs remain distinct and unreadable nested RAR stays unresolved', () => {
  const root = { type:'zip', id:'root', path:'top.zip', source:{} };
  const entries = [
    {path:'inside.zip',parent:null},
    ...[1,2].map(() => ({path:'file.tmp',parent:0,size:7,integrity:'unread'})),
    {path:'secret.RAR',parent:0,issue:'unsupported_archive'},
  ];
  const report = classify({ state:{pages:1,zip:{done:1},formats:{done:1},global:{files:2,bytes:14,incomplete:true}},
    logicalPage:()=>[root], evidence:kind => kind === 'zip' ? {root:root.id,entries} :
      {root:root.id,index:3,issue:'archive_payload_failed'} });
  assert.equal(report.summary.unresolvedRar,1);
  assert.equal(report.summary.totals.review.archived,2);
  assert.match(report.rows.review[0].path,/top.zip.*inside.zip.*file.tmp/);
  assert.notDeepEqual(report.rows.review[0].ref,report.rows.review[1].ref);
});

test('guided local review persists settings, bounds pages and invalidates on rescan', async t => {
  const missionRoot = mkdtempSync(join(tmpdir(),'classification-'));
  t.after(()=>rmSync(missionRoot,{recursive:true,force:true}));
  const options = {missionRoot,destination:'target-demo',calls:[overview,null],
    objects:Array.from({length:21},(_,i)=>({name:'private-'+i+'.tmp',size:i+1}))};
  const f = await fixture(t,options);
  const {revision} = await f.reset();
  for (const path of ['/scan','/assess','/verify']) await (await f.post(path,{revision})).text();
  const before = [f.requests.length,f.bodies.length];
  assert.equal((await f.post('/classify',{revision,rules:['*']})).status,400);
  assert.match(await (await f.post('/classify',{revision,rules:['temporary']})).text(),/"review":\{"count":21/);
  const read = async page => f.post('/classification-page',{revision,category:'review',page});
  assert.equal((await (await read(0)).json()).items.length,20);
  assert.equal((await (await read(1)).json()).items.length,1);
  assert.equal((await read(2)).status,400);
  assert.deepEqual([f.requests.length,f.bodies.length],before);
  assert.doesNotMatch(f.audit(),/private-/);
  await f.shutdown();
  const again = await fixture(t,options);
  const login = await again.reset();
  assert.deepEqual(login.mission.classification.rules,['temporary']);
  const rev = {revision:login.revision};
  assert.match(await (await again.post('/classify',{...rev,rules:[]})).text(),/"other":\{"count":21/);
  assert.doesNotMatch(await (await again.post('/rescan',rev)).text(),/"classification":/);
  assert.equal((await again.post('/classification-page',{...rev,page:0,category:'review'})).status,409);
});
