import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fixture, overview } from './fixture.mjs';

test('authenticated explorer searches, filters, pages and inspects saved occurrences without new reads', async t => {
  const missionRoot = mkdtempSync(join(tmpdir(), 'explorer-'));
  t.after(() => rmSync(missionRoot, { recursive: true, force: true }));
  const f = await fixture(t, { missionRoot, destination: 'target-demo', calls: [overview, null],
    objects: Array.from({length: 27}, (_, i) => ({ name: `photos/file-${String(i).padStart(2,'0')}.tmp`, size: i + 1 })) });
  const { revision } = await f.reset();
  for (const path of ['/scan','/assess','/verify','/classify']) await (await f.post(path, { revision })).text();
  const before = [f.requests.length, f.bodies.length];
  const result = await (await f.post('/explore', {revision, query:'FILE-0', folder:'team/photos', archived:false, page:0})).json();
  assert.equal(result.total, 10);
  assert.equal(result.items.length, 10);
  assert.equal(result.items[0].classification, 'uncertain');
  const detail = await (await f.post('/explore-detail', {revision,id:result.items[0].id})).json();
  assert.match(detail.path, /^team\/photos\//);
  assert.equal((await f.post('/explore', {revision, query:'x'.repeat(161)})).status, 400);
  assert.deepEqual([f.requests.length, f.bodies.length], before);
  assert.doesNotMatch(f.audit(), /photos\/file-/);
});
