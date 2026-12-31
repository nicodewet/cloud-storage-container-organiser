import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { nextAction, webScope, workflowSummary } from '../src/workflow.mjs';
import { fixture, overview } from './fixture.mjs';
import { startupWarning } from '../src/web.mjs';

function settings(t) {
  const missionRoot = mkdtempSync(join(tmpdir(), 'workflow-'));
  t.after(() => rmSync(missionRoot, { recursive: true, force: true }));
  return { missionRoot, destination: 'target-demo' };
}
test('two distinct buckets are mandatory and failed probes precede model access', async t => {
  const scope = { bucket: 'demo-bucket', roleArn: 'arn:aws:iam::123456789012:role/test', region: 'eu-west-1' };
  assert.throws(() => webScope(scope, {}));
  assert.throws(() => webScope({ ...scope, bucket: '' }, { S3_DESTINATION_BUCKET: 'target-demo' }));
  for (const name of ['demo-bucket','alias-s3alias','target/path']) assert.throws(() => webScope(scope, { S3_DESTINATION_BUCKET: name }));
  let probes = 0;
  for (const failProbe of ['demo-bucket', 'target-demo'])
    await assert.rejects(fixture(t, { ...settings(t), failProbe, api: 'responses', probe: async () => probes++ }), /bucket_check_failed/);
  assert.equal(probes, 0);
});
test('guided scan, assessment, follow-up and rescan enforce real dependencies', async t => {
  const f = await fixture(t, { ...settings(t), calls: [overview, null, null], reply: 'Review the archive candidates. Which should we inspect?' });
  const { revision, mission } = await f.reset();
  assert.equal(mission.next, 'scan');
  for (const path of ['/classify','/assess','/verify','/execute','/approve','/plan'])
    assert.ok((await f.post(path, { revision })).status >= 400);
  assert.equal((await f.post('/ask', { revision, question: 'Skip the scan' })).status, 409);
  const run = async path => (await f.post(path, { revision })).text();
  assert.match(await run('/scan'), /"next":"assess"/);
  assert.equal((await f.post('/ask', { revision, question: 'Skip assessment' })).status, 409);
  const assessment = await run('/assess');
  assert.match(assessment, /"next":"verify"/);
  assert.match(assessment, /"assessment":"Review/);
  assert.equal((await f.post('/assess', { revision })).status, 409);
  await f.ask('What should we inspect?');
  assert.match(f.bodies.at(-1), /Review the archive/);
  assert.equal(f.requests.length, 1);
  assert.match(await run('/verify'), /"next":"classify"/);
  assert.match(await run('/classify'), /"next":"blocked"/);
  assert.doesNotMatch(await run('/rescan'), /"assessment":/);
});
test('no model evidence cannot advance assessment', async t => {
  const f = await fixture(t, settings(t));
  const { revision } = await f.reset();
  await (await f.post('/scan', { revision })).text();
  assert.match(await (await f.post('/assess', { revision })).text(), /assessment_evidence_incomplete/);
  assert.equal((await f.reset()).mission.next, 'assess');
});
test('quota blocks startup for saved assessment stage only', async t => {
  const opt = settings(t);
  const probe = async () => Response.json({ error: { code: 'credit_balance_exhausted' } }, { status: 429 });
  const f = await fixture(t, { ...opt, api: 'responses', probe });
  const { revision, warning } = await f.reset();
  assert.match(warning.title, /No API credit/);
  await (await f.post('/scan', { revision })).text();
  await f.shutdown();
  await assert.rejects(fixture(t, { ...opt, api: 'responses', probe }), /assessment_requires_model/);
  const other = await fixture(t, { ...opt, destination: 'another-target' });
  assert.equal((await other.reset()).mission.next, 'scan');
});
test('only current matching reconciliation can complete a simulated downstream mission', () => {
  const s = { complete: true, assessment: {}, offset: 1, pages: 1, completed: true };
  assert.equal(nextAction(s), 'blocked');
  const binding = { scope: 'source', destination: 'dest', digest: 'v1' };
  const downstream = { ...binding, manifest: { ...binding, accounted: true, sourceCurrent: true, unresolved: 0, unresolvedArchives: 0, conflicts: 0 },
    approval: { ...binding, explicit: true, current: true } };
  assert.equal(nextAction(s, downstream), 'reconcile');
  downstream.reconciliation = { ...binding, success: true, current: true, integrity: true, accounted: true, unresolved: 0, unresolvedArchives: 0 };
  assert.equal(nextAction(s, downstream), 'complete');
  assert.equal(workflowSummary(s, downstream).reconciliation.digest, 'v1');
  assert.equal(workflowSummary(s).reconciliation, undefined);
  for (const [field, change] of [['approval',{current:false}],['manifest',{unresolvedArchives:1}],['reconciliation',{success:false}],['reconciliation',{digest:'old'}]]) {
    assert.equal(nextAction(s, { ...downstream, [field]: { ...downstream[field], ...change } }), 'blocked');
  }
  for (const step of ['complete','reconcile'])
    assert.match(startupWarning({ api: 'responses' }, 'provider_credit_balance_exhausted', step).impact, /without credit/);
});

test('a complete manifestable plan advances despite unresolved classification and keeps approval blocked', () => {
  const state = { complete:true, assessment:{}, offset:1, pages:1,
    classification:{totals:{review:{count:1}}}, planning:{manifestEligible:true} };
  assert.equal(nextAction(state), 'manifest');
  state.manifest = { unresolved:1, blockers:['uncertain_classification_requires_resolution'] };
  assert.equal(nextAction(state), 'manifest_blocked');
});

test('current explicit approval advances only the bound eligible manifest', () => {
  const state={complete:true,assessment:{},offset:1,pages:1,planning:{manifestEligible:true},
    manifest:{unresolved:0,blockers:[]},approval:{status:'approved'}};
  assert.equal(nextAction(state),'approved');
  state.manifest.blockers=['destination_key_conflicts'];
  assert.equal(nextAction(state),'manifest_blocked');
});

test('changed source after restart invalidates assessment before reuse', async t => {
  const opt = settings(t);
  const f = await fixture(t, { ...opt, calls: [overview, null] });
  const { revision } = await f.reset();
  for (const path of ['/scan', '/assess']) await (await f.post(path, { revision })).text();
  await f.shutdown();
  const changed = await fixture(t, { ...opt, objects: [{ name: 'replacement', size: 30 }] });
  const login = await changed.reset();
  assert.equal(login.mission.recheck, true);
  const result = await changed.ask('What changed?');
  assert.match(result, /source_changed_rescan_required/);
  assert.equal(changed.bodies.length, 0);
  const snapshot = (await changed.reset()).mission;
  assert.equal(snapshot.assessment, undefined);
  assert.equal(snapshot.stale, true);
});
test('model failure during assessment leaves evidence and usage available', async t => {
  const opt = settings(t);
  const f = await fixture(t, { ...opt, calls: ['fail'] });
  const { revision } = await f.reset();
  for (const path of ['/scan', '/assess']) await (await f.post(path, { revision })).text();
  const login = await f.reset();
  assert.equal(login.mission.complete, true);
  assert.equal(login.mission.next, 'assess');
  assert.equal(login.mission.spend.calls, 1);
  assert.equal((await f.post('/verify', { revision: login.revision })).status, 409);
});

test('audit and AWS timeout failures stop before model requests', async t => {
  let calls = 0;
  for (const config of [{ auditFailure: true }, { probeWait: 500, budgets: { requestMs: 50 } }])
    await assert.rejects(fixture(t, { ...settings(t), ...config, api: 'responses', probe: async () => calls++ }), /audit unavailable|bucket_check_failed/);
  assert.equal(calls, 0);
});

test('assessment startup fails for missing credentials, access, quota, model and timeout errors', async t => {
  const opt = settings(t);
  const f = await fixture(t, opt);
  const { revision } = await f.reset();
  await (await f.post('/scan', { revision })).text();
  await f.shutdown();
  for (const status of [0, 401, 429, 404, 408]) {
    let calls = 0;
    await assert.rejects(fixture(t, { ...opt, api: 'responses', noKey: status === 0, probe: async () => {
      calls++;
      if (status === 408) throw new DOMException('timeout', 'TimeoutError');
      return Response.json({ error: { code: status === 429 ? 'insufficient_quota' : 'unknown' } }, { status });
    } }), /assessment_requires_model/);
    assert.equal(calls, status ? 1 : 0);
  }
});

test('real adapter quota failure blocks assessment until a safe readiness retry', async t => {
  const original = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (url, options) => {
    if (url.startsWith('http://127.0.0.1:')) return original(url, options);
    assert.equal(url, 'https://api.openai.com/v1/responses');
    return Response.json({ error: { code: 'insufficient_quota', message: 'PRIVATE-DETAIL' } }, { status: 429 });
  });
  const f = await fixture(t, { ...settings(t), api: 'responses', probe: async () => Response.json({ status: 'completed' }) });
  const { revision } = await f.reset();
  await (await f.post('/scan', { revision })).text();
  const result = await (await f.post('/assess', { revision })).text();
  assert.match(result, /API quota exhausted/);
  assert.doesNotMatch(result + f.audit(), /PRIVATE-DETAIL/);
  assert.equal((await f.post('/assess', { revision })).status, 409);
  const retry = await Promise.all([f.post('/retry', { revision }), f.post('/retry', { revision })]);
  assert.equal(retry.filter(r => r.ok).length, 1);
  const info = await f.reset();
  assert.equal(info.mission.next, 'assess');
  assert.equal(info.warning, null);
  assert.equal(f.requests.length, 1);
});

test('incomplete page cannot pass the scan gate', async t => {
  const f = await fixture(t, { ...settings(t), listPage: () => '<ListBucketResult><IsTruncated>true</IsTruncated></ListBucketResult>' });
  const { revision } = await f.reset();
  const result = await (await f.post('/scan', { revision })).text();
  assert.match(result, /incomplete/);
  assert.equal((await f.post('/assess', { revision })).status, 409);
  assert.equal(f.bodies.length, 0);
});
