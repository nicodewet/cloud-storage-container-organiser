import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fixture, overview, verify } from './fixture.mjs';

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
  assert.equal(f.requests.length,3);
  assert.doesNotMatch(f.audit(),/photos\/a.jpg/);
});
