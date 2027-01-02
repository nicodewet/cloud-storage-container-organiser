import test from 'node:test';
import { Readable } from 'node:stream';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decodeArchive, extractArchiveMember } from '../src/formats.mjs';
import { compare } from '../src/global.mjs';
import { fixture, overview } from './fixture.mjs';
import { zip } from './zip-fixture.mjs';

// Synthetic picture.jpg containing the nine ASCII bytes "synthetic".
// Stored RAR4 with header and data CRCs, and a libarchive-generated 7z.
const rar = Buffer.from('UmFyIRoHAM+QcwAADQAAAAAAAAARqXQAgCsACQAAAAkAAAADVwLEQQAAAAAUMAsApIEAAHBpY3R1cmUuanBnc3ludGhldGljBLB7AAAHAA==', 'base64');
const seven = Buffer.from('N3q8ryccAAMxY22HEwAAAAAAAABuAAAAAAAAAF1ASi0AOZ5KAQH8ovzUHr4ZQv/+xLAAAQQGAAEJEwAHCwEAASMDAQEFXQAAgAAMCQAICgFXAsRBAAAFAREZAHAAaQBjAHQAdQByAGUALgBqAHAAZwAAABQKAQAePYiOzZjdARIKAQAePYiOzZjdARMKAQDEOYiOzZjdARUGAQAggKSBAAA=', 'base64');
const digest = data => createHash('sha256').update(data).digest('hex');
function tar(name, data, kind = '0') {
  const h = Buffer.alloc(512);
  h.write(name);
  h.write('0000644', 100);
  h.write(data.length.toString(8).padStart(11, '0'), 124);
  h.fill(32, 148, 156);
  h.write(kind, 156);
  if (kind === '2') h.write('outside', 157);
  h.write('ustar', 257);
  h.write('00', 263);
  h.write(h.reduce((n,x) => n+x,0).toString(8).padStart(6,'0') + '\0 ', 148);
  return Buffer.concat([h, Buffer.from(data), Buffer.alloc((512-data.length%512)%512+1024)]);
}
const decode = (data, name) => decodeArchive(data, name, 0, new AbortController().signal);
test('TAR, gzip, TAR.GZ, RAR and 7z share hashes and preserve nested ancestry', async () => {
  const plain = tar('picture.jpg', 'synthetic');
  for (const [name, bytes] of [['a.tar', plain], ['a.tar.gz', gzipSync(plain)], ['picture.jpg.gz', gzipSync('synthetic')],
    ['a.rar', rar], ['a.7z', seven]]) {
    const result = await decode(bytes, name);
    assert.equal(result.issue, undefined, name);
    assert.equal(result.entries[0].hash, digest('synthetic'));
    assert.equal(result.entries[0].path, 'picture.jpg');
  }
  const nested = await decode(tar('inside.rar', rar), 'root.tar');
  assert.equal(nested.entries[1].parent, 0);
  assert.equal(nested.entries[1].hash, digest('synthetic'));
  const pkg = await decode(tar('a.docx', zip([{ name: 'word/content.xml' }])), 'x.tar');
  assert.equal(pkg.entries.length, 1);
});

test('selected sequential archive member extraction writes only to a private temporary file', async t => {
  const archive=tar('folder/selected.txt','preserved payload');
  const report=await decode(archive,'backup.tar');
  assert.equal(report.entries[0].hash,digest('preserved payload'));
  const selected=await extractArchiveMember(archive,'backup.tar',0,0,new AbortController().signal);
  t.after(()=>selected.cleanup());
  const chunks=[]; for await(const chunk of selected.stream) chunks.push(chunk);
  assert.equal(selected.size,Buffer.byteLength('preserved payload'));
  assert.equal(Buffer.concat(chunks).toString(),'preserved payload');
});

test('untrusted sequential input fails closed on traversal, links, malformed data and limits', async () => {
  assert.equal((await decode(tar('../bad', 'x'), 'a.tar')).issue, 'unsafe_path');
  assert.equal((await decode(tar('link', '', '2'), 'a.tar')).issue, 'special_entry');
  assert.ok((await decode(rar.subarray(0, 35), 'a.rar')).issue);
  assert.equal((await decode(gzipSync(Buffer.alloc(200000)), 'bomb.gz')).issue, 'expansion_limit');
  const bad = gzipSync('test');
  bad[bad.length-7] ^= 1;
  assert.ok((await decode(bad, 'a.gz')).issue);
  assert.equal((await decode(Buffer.from('bad'), 'x.rar')).issue, 'unsupported_archive');
});

test('full and partial overlap use multiplicities and retain differences', () => {
  const list = ['A/x', 'A/y', 'B/new', 'B/z', 'C/new', 'C/unique'];
  const rows = list.map((name,i) => ({ parts: [name], ref: [i], size: 10, hash: digest(['x','y','x','y','x','z'][i]) }));
  const {summary, groups, treeExamples} = compare(rows);
  assert.equal(summary.full, 1);
  assert.equal(summary.partial, 2);
  assert.equal(summary.copies, 3);
  assert.equal(summary.savings, 30);
  assert.equal(summary.unmatched, 1);
  assert.equal(groups.length, 2);
  assert.ok(treeExamples.some(e => e.shared === 1 && e.rightOther === 1));
  assert.equal(compare(rows, { encrypted: 1 }).summary.full, 0);
});

function settings(t) {
  const missionRoot = mkdtempSync(join(tmpdir(), 'extra-test-'));
  t.after(() => rmSync(missionRoot, { recursive: true, force: true }));
  return { missionRoot, destination: 'target-demo', calls: [overview, null] };
}
async function run(f, revision, path) {
  const response = await f.post(path, { revision });
  assert.equal(response.status, 200);
  const lines = (await response.text()).trim().split('\n').map(line => JSON.parse(line));
  assert.ok(!lines.some(e => e.warning), lines.find(e => e.warning)?.warning);
  return lines.at(-2).mission;
}

test('saved ZIP with nested RAR joins cross-page standalone and compressed duplicate sets', {timeout:30000}, async t => {
  const first = zip([{ name: 'old.rar', body: rar, method: 8 }, { name: 'inner.zip', body:
    zip([{ name: 'moved.jpg', body: 'synthetic', method: 8 }]) }]);
  const rows = [['photos.zip', first], ['other.jpg', Buffer.from('synthetic')], ['different.jpg', Buffer.from('different')]];
  const opt = { ...settings(t), budgets: { maxObjects: 1 }, objectData: path => rows.find(([n]) => path.endsWith(n))[1],
    listPage(query) {
      const index = Number(query['continuation-token'] ?? 0);
      const [key, data] = rows[index];
      const more = index + 1 < rows.length;
      return '<ListBucketResult><IsTruncated>' + more + '</IsTruncated>' +
        (more ? '<NextContinuationToken>' + (index+1) + '</NextContinuationToken>' : '') +
        '<Contents><Key>team/' + key + '</Key><Size>' + data.length + '</Size><ETag>"same"</ETag></Contents></ListBucketResult>';
    } };
  const f = await fixture(t,opt);
  const { revision } = await f.reset();
  assert.equal((await f.post('/formats',{revision})).status,409);
  await run(f,revision,'/scan');
  const assessment = await (await f.post('/assess', { revision })).text();
  assert.match(assessment, /listing_truncated_unlisted_objects_unknown/);
  assert.match(assessment, /"next":"archives"/);
  assert.equal((await run(f,revision,'/archives')).next,'formats');
  assert.equal((await f.post('/verify',{revision})).status,409);
  await f.shutdown();
  const second = await fixture(t,opt);
  const login = await second.reset();
  assert.equal(login.mission.next,'formats');
  const more = await run(second,login.revision,'/formats');
  assert.equal(more.formats.files,1);
  assert.equal(more.next,'verify');
  await second.shutdown();
  const third = await fixture(t,opt);
  const progress = await third.reset();
  const done = await run(third,progress.revision,'/verify');
  assert.equal(done.global.sets,1);
  assert.equal(done.global.copies,2);
  assert.equal(done.global.savings,18);
  assert.equal(done.global.unmatched,1);
  assert.equal(done.global.incomplete,false);
  assert.match(JSON.stringify(done.matches), /old.rar.*picture.jpg/);
  assert.doesNotMatch(third.audit(), /picture.jpg|synthetic/);
  assert.equal(third.bodies.length,0);
  assert.equal(third.requests.filter(p=>p.endsWith('photos.zip')).length,3);
  await third.shutdown();
  const last = await fixture(t,opt);
  const saved = (await last.reset()).mission;
  assert.deepEqual(saved.global,done.global);
  assert.equal(saved.next,'classify');
});

test('global verification resumes only unpaid work after pausing at an approval', {timeout:30000}, async t => {
  const opt = { ...settings(t), budgets: { maxDownloadBytes: 0 }, objects: ['one','two'].map(name => ({ name, size: 9 })),
    objectData: () => Buffer.from('synthetic') };
  async function verify(app, rev, pause) {
    let count = 0, buffer = '';
    const response = await app.post('/verify', { revision: rev });
    for await (const part of response.body.pipeThrough(new TextDecoderStream())) {
      const lines = (buffer + part).split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        const e = JSON.parse(line);
        if (!e.approval) continue;
        if (++count === 2 && pause) await app.post('/pause', { revision: rev });
        else await app.post('/download-decision', { revision: rev, id: e.approval.id, allow: true });
      }
    }
    return count;
  }
  const f = await fixture(t,opt);
  const { revision } = await f.reset();
  await run(f,revision,'/scan');
  await run(f,revision,'/assess');
  assert.equal(await verify(f,revision,true),2);
  await f.shutdown();
  const next = await fixture(t,opt);
  assert.equal(await verify(next,(await next.reset()).revision,false),1);
  assert.equal((await next.reset()).mission.global.copies,1);
  assert.equal(next.requests.filter(p => p.endsWith('one')).length,0);
});

test('corrupt ZIP payloads cannot contribute to global matches', async t => {
  const data = zip([{name:'first.jpg',body:'same'}, {name:'second.jpg',body:'same',corrupt:true}]);
  const f = await fixture(t, {...settings(t), objects:[{name:'media.zip',size:data.length}], objectData:()=>data});
  const {revision} = await f.reset();
  for (const path of ['/scan','/assess','/archives']) await run(f,revision,path);
  const done = await run(f,revision,'/verify');
  assert.equal(done.global.incomplete,true);
  assert.equal(done.global.issues.integrity_failure,1);
  assert.equal(done.global.sets,0);
  assert.equal(done.global.savings,0);
});

test('new source invalidates additional reports, global results and individual matches', async t => {
  const opt = { ...settings(t), objects: ['one.rar','two.rar'].map(name => ({name,size:rar.length})), objectData:()=>rar };
  const f = await fixture(t,opt);
  const {revision} = await f.reset();
  for (const path of ['/scan','/assess','/formats']) await run(f,revision,path);
  const done = await run(f,revision,'/verify');
  assert.equal(done.global.sets,1);
  assert.equal(done.global.full,1);
  assert.equal(f.requests.length,3);
  await f.shutdown();
  const changed = await fixture(t,{...opt,objects:[{name:'new.rar',size:rar.length}]});
  await changed.reset();
  assert.match(await changed.ask('What changed?'),/source_changed_rescan_required/);
  const stale = await changed.reset();
  for (const key of ['formats','global','matches']) assert.equal(stale.mission[key],undefined);
  const fresh = await run(changed,stale.revision,'/rescan');
  assert.equal(fresh.spend.downloads,rar.length*2);
  assert.equal(fresh.global,undefined);
});

test('paused whole-object hashes are reused only for the matching standalone source', async t => {
  const { openMission } = await import('../src/mission.mjs');
  const { WEB_LIMITS } = await import('../src/config.mjs');
  const { verifyGlobal } = await import('../src/global.mjs');
  const m = openMission(settings(t).missionRoot, {bucket:'demo',prefix:''}, WEB_LIMITS);
  try {
    const objects = ['old','new'].map(key=>({key, size:9, etag:'opaque'}));
    m.append(objects, undefined, true);
    m.remember(objects[0], digest('synthetic'));
    const reads = [];
    const bucket = {async sha256(o) { reads.push(o.key); return digest('synthetic'); }};
    await verifyGlobal(m, bucket, new AbortController().signal, ()=>{}, ()=>{});
    assert.deepEqual(reads,['new']);
    assert.equal(m.state.global.sets,1);
  } finally { m.close(); }
});

test('S3 idle timeout retries and exhaustion leave later candidates verifiable and failed files retryable', {timeout:30000}, async t => {
  let slow = 0, flaky = 0;
  const options = { ...settings(t), objects: ['slow','flaky','ok'].map(name => ({ name, size: 9 })),
    budgets: { requestMs: 100 }, objectData: () => Buffer.from('synthetic'),
    wait: path => path.endsWith('slow') && ++slow <= 3 || path.endsWith('flaky') && ++flaky === 1 ? 500 : 0 };
  const f = await fixture(t, options);
  const { revision } = await f.reset();
  for (const path of ['/scan','/assess']) await run(f,revision,path);
  const raw = await (await f.post('/verify',{ revision })).text();
  const events = raw.trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(events.filter(e => e.retry).map(e => e.retry.attempt), [2,3,2]);
  assert.ok(events.some(e => e.counts?.failed === 1 && e.counts.remaining === 2));
  const result = events.at(-2).mission;
  assert.deepEqual(result.comparison, { total:3, completed:2, failed:1, remaining:0 });
  assert.equal(result.global.issues.aws_request_timeout,1);
  assert.equal(result.global.incomplete,true);
  assert.equal(result.global.sets,1);
  assert.equal(result.spend.downloads,54);
  assert.equal(slow,3);
  assert.equal(flaky,2);
  await f.shutdown();
  const g = await fixture(t,options);
  const login = await g.reset();
  assert.deepEqual(login.mission.comparison,result.comparison);
  const fixed = await run(g,login.revision,'/verify');
  assert.deepEqual(fixed.comparison, { total:3, completed:3, remaining:0, failed:0 });
  assert.equal(fixed.global.copies,2);
  assert.equal(fixed.global.incomplete,false);
  assert.equal(flaky,2);
  assert.equal(slow,4);
  assert.equal((await g.post('/verify',{revision:login.revision})).status,409);
});

test('an automatic retry pays for each attempt and cannot bypass a declined download approval', {timeout:30000}, async t => {
  const f = await fixture(t, { ...settings(t), objects: ['one','two'].map(name => ({name,size:9})),
    budgets: {requestMs:100,maxDownloadBytes:9}, wait: path => path.endsWith('one') ? 500 : 0 });
  const {revision} = await f.reset();
  for (const path of ['/scan','/assess']) await run(f,revision,path);
  const response = await f.post('/verify',{revision});
  let raw = '', partial = '';
  for await (const text of response.body.pipeThrough(new TextDecoderStream())) {
    raw += text;
    const lines = (partial + text).split('\n');
    partial = lines.pop();
    for (const line of lines) {
      const {approval} = JSON.parse(line);
      if (approval) await f.post('/download-decision',{revision,id:approval.id,allow:false});
    }
  }
  assert.match(raw,/download_approval_declined/);
  assert.equal(f.requests.filter(p=>p.endsWith('one')).length,1);
  assert.equal(f.requests.filter(p=>p.endsWith('two')).length,0);
  assert.equal((await f.reset()).mission.global,undefined);
});

test('only failed additional reports are retried and invalidate the dependent comparison', {timeout:30000}, async t => {
  let unavailable = true;
  const options = {...settings(t), objects: ['pass.rar','retry.rar'].map(name => ({ name, size: rar.length })),
    objectData: () => rar, budgets:{requestMs:100}, wait: path => unavailable && path.endsWith('retry.rar') ? 500 : 0};
  const f = await fixture(t,options);
  const {revision} = await f.reset();
  for (const path of ['/scan','/assess','/formats']) await run(f,revision,path);
  const partial = await run(f,revision,'/verify');
  assert.equal(partial.formats.issues.aws_request_timeout,1);
  const reads = f.requests.length;
  const classified = await run(f,revision,'/classify');
  assert.equal(classified.classification.unresolvedRar,1);
  assert.equal(classified.classification.incomplete,true);
  assert.equal(classified.next,'blocked');
  assert.equal(f.requests.length,reads);
  assert.equal(partial.global.incomplete,true);
  unavailable = false;
  const repaired = await run(f,revision,'/formats');
  assert.equal(repaired.classification,undefined);
  assert.equal(repaired.formats.files,2);
  assert.deepEqual(repaired.formats.issues,{});
  assert.equal(repaired.global,undefined);
  assert.equal(repaired.next,'verify');
  assert.equal(f.requests.filter(p=>p.endsWith('pass.rar')).length,1);
  assert.equal(f.requests.filter(p=>p.endsWith('retry.rar')).length,4);
  await f.shutdown();
  const again = await fixture(t,options);
  const done = await run(again,(await again.reset()).revision,'/verify');
  assert.equal(done.global.sets,1);
  assert.equal(done.global.incomplete,false);
  assert.equal(again.requests.length,1);
});

test('RAR failures distinguish truncated, encrypted, multi-volume and checksum issues', async () => {
  assert.equal((await decode(rar.subarray(0,7),'a.rar')).issue,'archive_truncated');
  for (const [flag,reason] of [[128,'encrypted'],[1,'missing_archive_volume']]) {
    const flagged = Buffer.from(rar);
    flagged[10] |= flag;
    assert.equal((await decode(flagged,'a.rar')).issue,reason);
  }
  const rar5 = Buffer.from('UmFyIRoHAQDFGjMyAwEAADkERCYYAgIJBAkAVwLEQQAAC3BpY3R1cmUuanBnc3ludGhldGljGbI6NQMFAAA=', 'base64');
  assert.equal((await decode(rar5,'a.rar')).entries[0].hash, digest('synthetic'));
  rar5[rar5.indexOf('synthetic')] ^= 1;
  assert.equal((await decode(rar5,'a.rar')).issue,'archive_checksum_failed');
  const damaged = Buffer.from(rar);
  damaged[damaged.indexOf('synthetic')] ^= 1;
  assert.equal((await decode(damaged,'a.rar')).issue,'archive_checksum_failed');
});

test('stalled payload restart hashes a fresh stream and counts each reservation', {timeout:30000}, async t => {
  let reads = 0;
  const f = await fixture(t,{...settings(t), objects:['first','second'].map(name => ({name,size:9})),
    budgets:{requestMs:100}, objectData:() => {
      if (++reads > 1) return Buffer.from('synthetic');
      const stalled = new Readable({read() {}});
      stalled.push(Buffer.from('partial'));
      return stalled;
    }});
  const { revision } = await f.reset();
  for (const path of ['/scan','/assess']) await run(f,revision,path);
  const done = await run(f,revision,'/verify');
  assert.equal(reads,3);
  assert.equal(done.spend.downloads,27);
  assert.equal(done.global.sets,1);
  assert.equal(done.comparison.failed,0);
});

test('pause interrupts automatic backoff without dispatching a second read', {timeout:30000}, async t => {
  const f = await fixture(t,{...settings(t), objects:['first','second'].map(name => ({name,size:9})),
    budgets:{requestMs:100}, wait:path => path.endsWith('first') ? 1000 : 0});
  const { revision } = await f.reset();
  for (const path of ['/scan','/assess']) await run(f,revision,path);
  const response = await f.post('/verify',{revision});
  let raw = '',paused = false;
  for await (const part of response.body.pipeThrough(new TextDecoderStream())) {
    raw += part;
    if (!paused && raw.includes('"retry"')) {
      paused = true;
      assert.equal((await f.post('/pause',{revision})).status,204);
    }
  }
  assert.ok(paused);
  assert.match(raw,/"reason":"paused"/);
  assert.equal(f.requests.filter(p=>p.endsWith('first')).length,1);
  const login = await f.reset();
  assert.deepEqual(login.mission.comparison,{total:2,completed:0,failed:0,remaining:2});
  assert.equal(login.mission.global,undefined);
});
