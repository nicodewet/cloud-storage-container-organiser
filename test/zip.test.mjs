import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspectZip, readEntry } from '../src/zip.mjs';
import { zip } from './zip-fixture.mjs';
import { fixture, overview } from './fixture.mjs';

const signal = new AbortController().signal;
function reader(data, calls = []) {
  return async (start, length) => {
    assert.ok(start >= 0 && length > 0 && start + length <= data.length);
    calls.push([start, length]);
    return data.subarray(start, start + length);
  };
}
const inspect = (data, calls) => inspectZip({ id: 'root', source: { size: data.length } }, reader(data, calls), signal);

test('ZIP64 reads a large object selectively and preserves nested provenance', async () => {
  const calls = [];
  const data = zip([{ name: 'large.mov', body: Buffer.alloc(1024 * 1024) },
    { name: 'backup.zip', method: 8, body: zip([{ name: 'album/' }, { name: 'album/λ.jpg', body: 'one' },
      { name: 'album/λ.jpg', body: 'two' }, { name: 'inner.zip', body: zip([{ name: 'video.mp4' }]) }]) },
    { name: 'document.docx', body: zip([{ name: 'word/content.xml' }]) }], true);
  const { entries, summary, root } = await inspect(data, calls);
  assert.equal(root, 'root');
  assert.deepEqual(summary.types, { image: 2, video: 2, package: 1 });
  assert.deepEqual(summary.issues, {});
  assert.equal(summary.nested, 2);
  assert.equal(summary.folders, 1);
  assert.equal(entries[3].path, 'album/λ.jpg');
  assert.equal(entries[3].parent, 1);
  assert.equal(entries[6].parent, 5);
  assert.equal(entries[1].integrity, 'crc_checked');
  assert.equal(entries[0].integrity, 'unread');
  assert.ok(calls.every(([start]) => start > 1000000));
  assert.ok(calls.reduce((sum, [, n]) => sum + n, 0) < 100000);
});

test('selected reads require matching local headers, expansion allowance and CRC', async () => {
  const b = zip([{ name: 'file', method: 8, body: 'some content' }]);
  const [entry] = (await inspect(b)).entries;
  const read = expanded => readEntry(entry, entry.directoryOffset, reader(b), { expanded });
  assert.equal((await read(100)).toString(), 'some content');
  await assert.rejects(read(5), /expansion_limit/);
  b[30] ^= 1;
  await assert.rejects(read(100), /local_header_mismatch/);
  const bad = zip([{ name: 'x.zip', body: 'invalid', corrupt: true }]);
  assert.deepEqual((await inspect(bad)).summary.issues, { integrity_failure: 1 });
});

test('unsafe, encrypted, oversized, packaged and unsupported entries stay unresolved', async () => {
  const data = zip([{ name: '../x.zip' }, { name: '/abs' }, { name: 'C:\\bad' },
    { name: 'link.zip', mode: 0xa000 }, { name: 'private.zip', flags: 1 },
    { name: 'bad', method: 14 }, { name: 'other.tar' },
    { name: 'bomb.zip', body: Buffer.alloc(100000), method: 8 }]);
  const { summary } = await inspect(data);
  assert.equal(summary.files, 0);
  assert.deepEqual(summary.issues, { unsafe_path: 3, special_entry: 1, encrypted: 1, unsupported_method: 1,
    unsupported_archive: 1, ratio_limit: 1 });
  const pkg = await inspect(zip([{ name: '[Content_Types].xml' }, { name: 'word/data' }]));
  assert.equal(pkg.entries.length, 0);
  assert.equal(pkg.summary.issues.possible_package, 1);
  const malformed = zip([{ name: 'x' }]);
  malformed.writeUInt32LE(999, malformed.length - 6);
  assert.equal((await inspect(malformed)).summary.issues.malformed_zip, 1);
  let deep = zip([]);
  for (let i = 0; i < 5; i++) deep = zip([{ name: 'nested.zip', body: deep }]);
  assert.equal((await inspect(deep)).summary.issues.depth_limit, 1);
});

test('ZIP workflow enforces order, resumes paid reads, protects private entries and rejects corrupt evidence', { timeout: 30000 }, async t => {
  const missionRoot = mkdtempSync(join(tmpdir(), 'zip-test-'));
  t.after(() => rmSync(missionRoot, { recursive: true, force: true }));
  const data = zip([{ name: 'PRIVATE-NAME.jpg', body: 'PRIVATE-DATA' }]);
  const opt = { missionRoot, destination: 'target-demo', calls: [overview, null],
    objects: ['first.zip', 'second.zip'].map(name => ({ name, size: data.length })),
    objectData: () => data, budgets: { maxDownloadBytes: 0 } };
  const f = await fixture(t, opt);
  const { revision } = await f.reset();
  assert.equal((await f.post('/archives', { revision })).status, 409);
  await (await f.post('/scan', { revision })).text();
  assert.equal((await f.post('/archives', { revision })).status, 409);
  assert.match(await (await f.post('/assess', { revision })).text(), /"next":"archives"/);
  assert.equal((await f.post('/verify', { revision })).status, 409);
  assert.equal((await f.post('/archives', { revision, key: 'other' })).status, 400);
  async function run(app, rev, pause) {
    const res = await app.post('/archives', { revision: rev });
    let raw = '', buffer = '', count = 0;
    for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
      raw += chunk;
      const lines = (buffer + chunk).split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        const { approval } = JSON.parse(line);
        if (!approval) continue;
        if (++count === 2 && pause) await app.post('/pause', { revision: rev });
        else await app.post('/download-decision', { revision: rev, id: approval.id, allow: true });
      }
    }
    assert.doesNotMatch(raw + app.audit(), /PRIVATE-NAME|PRIVATE-DATA/);
    return raw;
  }
  assert.match(await run(f, revision, true), /"reason":"paused"/);
  assert.equal(f.requests.filter(p => p.endsWith('.zip')).length, 1);
  await f.shutdown();
  const next = await fixture(t, opt);
  const login = await next.reset();
  assert.equal(login.mission.zip.done, 1);
  assert.match(await run(next, login.revision), /"next":"verify"/);
  assert.equal((await next.reset()).mission.zip.files, 2);
  assert.equal(next.requests.filter(p => p.endsWith('.zip')).length, 1);
  await next.shutdown();
  const path = join(missionRoot, readdirSync(missionRoot)[0], 'zip-0');
  writeFileSync(path, '{}');
  await assert.rejects(fixture(t, opt));
});

test('ZIP comments and sparse ZIP64 offsets do not require full object reads', async () => {
  const comment = Buffer.alloc(60000, 32);
  const archive = zip([{ name: 'image.heic', body: 'abc' }]);
  archive.writeUInt16LE(comment.length, archive.length - 2);
  assert.equal((await inspect(Buffer.concat([archive, comment]))).summary.files, 1);

  // Simulate a ZIP64 directory beyond 4 GiB without allocating the preceding data.
  const b = zip([{ name: 'x.mov', body: 'x' }], true);
  const shift = 2 ** 32;
  const footer = b.length - 98;
  for (const pos of [footer + 48, footer + 64]) b.writeBigUInt64LE(b.readBigUInt64LE(pos) + BigInt(shift), pos);
  const tail = Buffer.concat([Buffer.alloc(4096 - b.length), b]);
  const size = shift + b.length;
  const result = await inspectZip({ id: 'large', source: { size } }, async (offset, n) => {
    assert.equal(offset, size - 4096);
    assert.equal(n, 4096);
    return tail;
  }, signal);
  assert.ok(result.entries[0].directoryOffset > shift);
  assert.equal(result.summary.types.video, 1);
});

test('entry limits and sensitive metadata stop indexing without exposing names', async () => {
  const over = zip([]);
  over.writeUInt16LE(10001, 8);
  over.writeUInt16LE(10001, 10);
  assert.equal((await inspect(over)).summary.issues.directory_limit, 1);
  const b = zip([{ name: 'PRIVATE-SECRET' }]);
  const result = await inspectZip({ id: 'source', source: { size: b.length } }, reader(b), signal, () => true);
  assert.equal(result.summary.issues.sensitive_metadata, 1);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE-SECRET/);
});

test('changed ZIP sources invalidate entry summaries before reuse and rescan removes reports', async t => {
  const missionRoot = mkdtempSync(join(tmpdir(), 'zip-change-'));
  t.after(() => rmSync(missionRoot, { recursive: true, force: true }));
  const data = zip([{ name: 'one.jpg' }]);
  const opt = { missionRoot, destination: 'target-demo', calls: [overview, null],
    objects: [{ name: 'album.zip', size: data.length }], objectData: () => data };
  const f = await fixture(t, opt);
  const { revision } = await f.reset();
  for (const path of ['/scan', '/assess', '/archives']) await (await f.post(path, { revision })).text();
  assert.equal((await f.reset()).mission.zip.files, 1);
  await f.shutdown();
  const changed = await fixture(t, { ...opt, objects: [{ name: 'album.zip', size: data.length + 1 }] });
  const login = await changed.reset();
  assert.equal(login.mission.recheck, true);
  const attempt = await (await changed.post('/verify', { revision: login.revision })).text();
  assert.match(attempt, /source_changed_rescan_required/);
  const stale = await changed.reset();
  assert.equal(stale.mission.zip, undefined);
  assert.equal(changed.requests.length, 1);
  await (await changed.post('/rescan', { revision: stale.revision })).text();
  const fresh = await changed.reset();
  assert.equal(fresh.mission.zip, undefined);
  assert.equal(fresh.mission.spend.downloads, data.length);
  assert.equal(readdirSync(join(missionRoot, readdirSync(missionRoot)[0])).includes('zip-0'), false);
});
