import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fixture, content } from './fixture.mjs';
import { webPolicy, WEB_LIMITS } from '../src/config.mjs';
import { openMission } from '../src/mission.mjs';

function root(t) {
  const dir = mkdtempSync(join(tmpdir(), 'mission-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
async function run(f, revision, path, answer, question) {
  const response = await f.post(path, { revision, question });
  assert.equal(response.status, 200);
  const events = [];
  let buffer = '';
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    const lines = (buffer + chunk).split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      const event = JSON.parse(line);
      events.push(event);
      if (event.approval) {
        const allow = await answer(event.approval);
        if (typeof allow === 'boolean')
          assert.equal((await f.post('/download-decision', { revision, id: event.approval.id, allow })).status, 204);
      }
    }
  }
  return events;
}
const listing = query => {
  const first = !query['continuation-token'];
  return '<ListBucketResult><IsTruncated>' + first + '</IsTruncated>' +
    (first ? '<NextContinuationToken>PRIVATE-TOKEN</NextContinuationToken>' : '') +
    '<Contents><Key>team/' + (first ? 'first' : 'second') + '</Key><Size>' + content.length +
    '</Size><ETag>"same"</ETag></Contents></ListBucketResult>';
};

test('scan checkpoints resume after restart without relisting, leaking tokens or resetting spend', { timeout: 20000 }, async t => {
  const missionRoot = root(t);
  const settings = { missionRoot, listPage: listing, budgets: { awsBudget: 0, maxObjects: 1 } };
  const f = await fixture(t, settings);
  const { revision } = await f.reset();
  let n = 0;
  const events = await run(f, revision, '/scan', async q => {
    assert.equal(q.kind, 'aws');
    if (++n === 1) return true;
    assert.equal((await f.post('/pause', { revision })).status, 204);
  });
  assert.equal(f.requests.length, 1);
  assert.doesNotMatch(JSON.stringify(events), /PRIVATE-TOKEN/);
  assert.equal(events.at(-2).mission.count, 1);
  await f.shutdown();

  const second = await fixture(t, settings);
  const fresh = await second.reset();
  assert.equal(fresh.mission.count, 1);
  assert.equal(fresh.mission.spend.attempts, 1);
  const done = await run(second, fresh.revision, '/scan', () => true);
  assert.equal(done.at(-2).mission.count, 2);
  assert.equal(done.at(-2).mission.complete, true);
  assert.equal(second.requests.length, 1);
  const verified = await run(second, fresh.revision, '/verify');
  assert.equal(verified.at(-2).mission.offset, 2);
  assert.equal(second.bodies.length, 0);
});

test('pausing verification keeps finished hashes and a fresh chat cannot erase cost', { timeout: 20000 }, async t => {
  const f = await fixture(t, { missionRoot: root(t), budgets: { maxDownloadBytes: 0 },
    objects: ['x', 'y'].map(name => ({ name, size: content.length })) });
  const { revision } = await f.reset();
  await run(f, revision, '/scan');
  let prompts = 0;
  await run(f, revision, '/verify', async () => {
    if (++prompts === 1) return true;
    await f.post('/pause', { revision });
  });
  const next = await f.reset();
  assert.equal(next.mission.spend.downloads, content.length);
  const results = await run(f, next.revision, '/verify', () => true);
  const { verification } = results.find(event => event.verification);
  assert.equal(verification.cached, 1);
  assert.equal(verification.files, 1);
  assert.equal(verification.total, content.length);
  assert.equal(verification.read, 0);
  assert.equal(results.at(-2).mission.verified, 1);
  assert.equal(f.requests.length, 3);
  const repeated = await run(f, next.revision, '/rescan');
  assert.equal(repeated.at(-2).mission.verified, 0);
  assert.equal(repeated.at(-2).mission.spend.attempts, 4);
});

test('model budget is checked before dispatch and retained across conversations', { timeout: 20000 }, async t => {
  const f = await fixture(t, { missionRoot: root(t), budgets: { modelBudget: 0 } });
  const { revision } = await f.reset();
  await run(f, revision, '/ask', q => {
    assert.equal(q.kind, 'model');
    assert.ok(q.usd > 0);
    assert.equal(f.bodies.length, 0);
    return true;
  }, 'What is here?');
  const next = await f.reset();
  assert.equal(next.mission.spend.calls, 1);
  await run(f, next.revision, '/ask', q => {
    assert.ok(q.spent > 0);
    return false;
  }, 'Again?');
  assert.equal(f.bodies.length, 1);
  assert.equal(f.requests.length, 1);
});

test('checkpoint isolation, exclusive access, invalid state and configuration', t => {
  const path = root(t);
  const scope = { bucket: 'fixture', prefix: 'a/' };
  const m = openMission(path, scope, WEB_LIMITS);
  m.append([{ key: 'a/file', size: 3 }], undefined, true);
  assert.throws(() => openMission(path, scope, WEB_LIMITS));
  m.close();
  writeFileSync(join(path, readdirSync(path)[0], 'progress'), '{}');
  assert.throws(() => openMission(path, scope, WEB_LIMITS));
  const other = openMission(path, { ...scope, prefix: 'b/' }, WEB_LIMITS);
  assert.equal(other.summary().count, 0);
  other.close();
  assert.throws(() => webPolicy({ MODEL_BUDGET_USD: '-1' }));
  assert.equal(webPolicy({ AWS_REQUEST_LIMIT: '500000' }).maxS3Requests, 500000);
});

test('individual AWS timeout stops a stalled page without advancing inventory', async t => {
  const f = await fixture(t, { missionRoot: root(t), budgets: { requestMs: 50 }, wait: 1000 });
  const { revision } = await f.reset();
  const events = await run(f, revision, '/scan');
  assert.match(JSON.stringify(events), /aws_request_timeout/);
  assert.equal(events.at(-2).mission.count, 0);
  assert.equal(events.at(-2).mission.complete, false);
});

test('cancelling a pending approval sends no request and saves no active task', async t => {
  const f = await fixture(t, { missionRoot: root(t), budgets: { awsBudget: 0 } });
  const { revision } = await f.reset();
  const events = await run(f, revision, '/scan', async () => {
    assert.equal((await f.post('/cancel', { revision: 'wrong' })).status, 409);
    assert.equal((await f.post('/cancel', { revision })).status, 204);
  });
  assert.equal(events.at(-2).mission.task, null);
  assert.equal(f.requests.length, 0);
});

test('a saved inventory larger than the analysis window is paged without silently dropping records', t => {
  const m = openMission(root(t), { bucket: 'fixture' }, WEB_LIMITS);
  try {
    for (let page = 0; page < 51; page++) {
      const objects = Array.from({ length: 1000 }, (_, i) => ({ key: page + '/' + i, size: 1 }));
      m.append(objects, String(page), page === 50);
    }
    assert.equal(m.state.count, 51000);
    const first = m.window(() => true);
    assert.equal(first.truncated, true);
    assert.equal(first.objects.length, 50000);
    m.advance(first.end);
    const second = m.window(() => true);
    assert.equal(second.objects[0].key, '50/0');
    assert.equal(second.objects.length, 1000);
  } finally { m.close(); }
});

test('chat switches saved batches with fresh context and no new listing', { timeout: 15000 }, async t => {
  const f = await fixture(t, { missionRoot: root(t), listPage: listing, budgets: { maxObjects: 1 } });
  const { revision } = await f.reset();
  const first = await run(f, revision, '/ask', null, 'FIRST-MARKER');
  assert.deepEqual(first.find(e => e.batch).batch, { start: 0, end: 1, pages: 2 });
  assert.equal((await f.post('/batch', { revision, page: 2 })).status, 400);
  const next = await (await f.post('/batch', { revision, page: 1 })).json();
  assert.notEqual(next.revision, revision);
  const events = await run(f, next.revision, '/ask', null, 'next');
  assert.equal(events.find(e => e.batch).batch.start, 1);
  assert.doesNotMatch(f.bodies.at(-1), /FIRST-MARKER/);
  assert.equal(f.requests.length, 2);
});

test('disk guard stops the page before committing it', async t => {
  const f = await fixture(t, { missionRoot: root(t), budgets: { inventoryDiskBytes: 10 } });
  const { revision } = await f.reset();
  const result = await run(f, revision, '/scan');
  assert.match(JSON.stringify(result), /inventory_disk_or_size_limit/);
  assert.equal(result.at(-2).mission.pages, 0);
  assert.equal(result.at(-2).mission.complete, false);
});

test('turn-specific request limit protects the provider before a second call', async t => {
  const f = await fixture(t, { calls: [['storage__storage_overview', {}]], budgets: { turnModelCalls: 1 } });
  await f.reset();
  assert.match(await f.ask('overview'), /turn_model_limit/);
  assert.equal(f.bodies.length, 1);
});

test('logical inventory preserves provenance and accounts for mixed pages without exposing keys', t => {
  const path = root(t);
  const scope = { bucket: 'fixture', region: 'eu-west-1', owner: '123456789012', prefix: 'a/', destination: 'target' };
  let m = openMission(path, scope, WEB_LIMITS);
  t.after(() => m.close());
  const zip = { key: 'a/private/λ.ZIP', size: 100, modified: '2026-01-03T00:00:00Z', etag: '"opaque"', storageClass: 'STANDARD' };
  m.append([zip, { key: 'a/folder/', size: 0 }, { key: 'a/empty', size: 0 }], 'next', false);
  assert.equal(m.summary().complete, false);
  assert.throws(() => m.append([{ key: 'outside', size: 1 }], undefined, true));
  m.append(['movie.mov', 'trip.tgz', 'letter.docx', 'picture.HEIC', 'music.mp3', 'unknown.zzz', 'readme.txt']
    .map(name => ({ key: 'a/' + name, size: 10 })), undefined, true);
  const [record, marker, empty] = m.logicalPage(0);
  assert.deepEqual(record.source, { ...zip, bucket: scope.bucket, owner: scope.owner, region: scope.region });
  assert.equal(record.path, zip.key);
  assert.deepEqual(record.ancestry, []);
  assert.equal(record.coverage, 'unopened');
  assert.equal(marker.coverage, 'marker');
  assert.equal(empty.type, 'unknown');
  const snapshot = m.summary();
  assert.equal(snapshot.empty, 1);
  assert.equal(snapshot.archives, 2);
  assert.deepEqual(snapshot.types.zip, { count: 1, bytes: 100 });
  assert.equal(snapshot.types.unknown.count, 2);
  assert.equal(snapshot.types.package.count, 1);
  assert.equal(Object.values(snapshot.types).reduce((n, row) => n + row.bytes, 0), 170);
  assert.equal(Object.values(snapshot.types).reduce((n, row) => n + row.count, 0), 10);
  assert.doesNotMatch(JSON.stringify(snapshot), /private|opaque|λ/);
  m.remember(zip, 'a'.repeat(64));
  m.state.spend.downloads = 100;
  m.state.task = 'verify';
  m.save();
  m.close();
  m = openMission(path, scope, WEB_LIMITS);
  assert.deepEqual(m.summary().types, snapshot.types);
  assert.throws(() => m.logicalPage(0));
  m.checked();
  assert.deepEqual(m.logicalPage(0)[0], record);
  assert.equal(m.cached([zip]).get(zip.key), 'a'.repeat(64));
  assert.equal(m.summary().task, 'verify');
  m.invalidate();
  assert.throws(() => m.logicalPage(0));
  m.reset();
  assert.equal(m.summary().spend.downloads, 100);
  m.append([{ ...zip, etag: '"changed"' }], undefined, true);
  assert.notEqual(m.logicalPage(0)[0].id, record.id);
  assert.equal(m.summary().archives, 1);
});
