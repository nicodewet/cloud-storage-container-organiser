import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, statSync } from 'node:fs';
import { fixture, credentials, folder, overview, verify, content, key } from './fixture.mjs';

test('conversation retains evidence, isolates reset and keeps secrets local', async t => {
  const f = await fixture(t, { calls: [folder, null, overview], reply: 'One object · list_folder' });
  assert.equal(f.address.address, '127.0.0.1');
  const info = await f.reset();
  assert.equal(info.scope, 's3://demo-bucket/team/');
  assert.equal(f.bodies.length, 0);
  const first = await f.ask('MARKER count photos');
  assert.match(first, /One object/, first);
  assert.match(first, /"objects":1/);
  assert.match(f.bodies[1], /photos/);
  const next = await f.ask('How large is it?');
  assert.match(next, /Measured inventory/);
  assert.match(f.bodies[2], /MARKER/);
  assert.match(f.bodies[2], /list_folder/);
  assert.equal(f.requests.length, 1);
  assert.ok(f.auth.every(a => a === 'Bearer ' + key));
  assert.equal((await f.reset()).scope, info.scope);
  assert.deepEqual(readdirSync(f.dir), ['audit']);
  assert.equal((await f.post('/ask', { revision: info.revision, question: 'old' })).status, 400);
  await f.ask('fresh');
  assert.doesNotMatch(f.bodies.at(-1), /MARKER/);
  for (const secret of [content, key, ...Object.values(credentials)])
    assert.ok(![first, next, f.audit(), ...f.bodies].join('').includes(secret));
});

test('verification, inference, uncertainty and reuse', async t => {
  const f = await fixture(t, { calls: [['storage__suspected_duplicate_folders', {}], verify, null, verify] });
  await f.reset();
  const answer = await f.ask('Check copies');
  assert.match(answer, /Inference/);
  assert.match(answer, /verified_duplicates/);
  assert.match(answer, /"unverifiedFiles":1/);
  assert.match(answer, /object reads unverified/);
  await f.ask('Repeat');
  assert.equal(f.requests.filter(p => p.includes('photos')).length, 1);
  assert.ok(!f.bodies.join('').includes(content));
  assert.match(f.audit(), /verified_duplicates/);
});

test('reject direct requests, invalid arguments and unregistered tools', async t => {
  const f = await fixture(t, { calls: [['storage__list_folder', { path: '../' }], ['bash', {}]] });
  const { revision } = await f.reset();
  for (const headers of [{ origin: 'http://bad' }, { authorization: '' }])
    assert.equal((await f.post('/new', {}, headers)).status, 403);
  for (const data of [{ question: '' }, { question: 1 }, { question: key }, { question: 'x', limits: {} }])
    assert.equal((await f.post('/ask', { revision, ...data })).status, 400);
  assert.equal((await fetch(f.origin + '/audit')).status, 403);
  assert.equal(f.requests.length, 0);
  assert.match(await f.ask('bad path'), /invalid_arguments/);
  assert.equal(f.requests.length, 1);
  assert.match(f.audit(), /request_denied/);
  assert.equal(statSync(f.log).mode & 0o077, 0);
});

test('changing scope and restarting each get fresh state', async t => {
  for (const prefix of ['team/', 'other/', 'other/']) {
    const f = await fixture(t, { prefix });
    assert.equal((await f.reset()).scope, 's3://demo-bucket/' + prefix);
    assert.doesNotMatch(await f.ask('fresh'), /MARKER/);
    assert.doesNotMatch(f.bodies[0], /MARKER/);
    await f.ask('MARKER');
    assert.match(f.bodies[1], /MARKER/);
    await f.shutdown();
    assert.deepEqual(readdirSync(f.dir), ['audit']);
  }
});

test('provider failure is sanitised and charged, and terminal failure stops further work', async t => {
  const f = await fixture(t, { calls: [null, 'fail'] });
  await f.reset();
  await f.ask('start');
  const failure = await f.ask('again');
  assert.match(failure, /provider failed/);
  assert.match(failure, /"modelCalls":2/);
  assert.doesNotMatch(failure + f.audit(), /CANARY/);
  assert.match(await f.ask('retry'), /incomplete/);
  assert.equal(f.bodies.length, 2);
});

for (const [limit, value, reason] of [
  ['maxModelCalls', 1, 'model call limit'],
  ['maxOutputTokens', 1536, 'output token limit'],
  ['maxInputTokens', 9000, 'input token limit'],
  ['transferBytes', 4600000, 'transfer limit'],
]) test('cumulative ' + limit, async t => {
  const f = await fixture(t, { budgets: { [limit]: value } });
  await f.reset();
  assert.match(await f.ask('first'), /Three folders/);
  let result = await f.ask('second');
  if (limit === 'maxOutputTokens' && result.includes('Three folders')) {
    assert.match(result, /"outputReserved":1536/);
    result = await f.ask('remaining');
  }
  assert.ok(result.includes(reason), result);
  const attempts = f.bodies.length;
  assert.match(await f.ask('third'), /incomplete/);
  assert.equal(f.bodies.length, attempts);
  assert.match(f.audit(), /incomplete/);
});

test('failed retries consume AWS and download allowances across turns', async t => {
  const f = await fixture(t, { calls: [verify, null, verify], retry: true,
    budgets: { maxS3Requests: 3, maxDownloadBytes: 2 * content.length } });
  await f.reset();
  assert.match(await f.ask('verify'), /unverifiedFiles/);
  const next = await f.ask('verify again');
  assert.match(next, /download_budget_exhausted/);
  assert.match(next, /"downloadedBytes":24/);
  assert.equal(f.requests.length, 3);
});

test('tool failures count and oversized results are visible', async t => {
  const f = await fixture(t, { calls: [folder, null, folder], budgets: { maxToolCalls: 1, maxToolResultChars: 30 } });
  await f.reset();
  assert.match(await f.ask('count'), /result too large/);
  assert.match(await f.ask('again'), /tool call budget exhausted/);
  assert.match(f.audit(), /tool_call_budget_exhausted/);
});

for (const [limit, reason] of [
  ['metadataBytes', 'inventory limit'], ['maxObjects', 'inventory limit'],
  ['stateBytes', 'temporary storage limit'], ['contextBytes', 'payload limit'],
  ['executionMs', 'execution time limit'],
]) test('visible loss of coverage for ' + limit, async t => {
  const f = await fixture(t, { budgets: { [limit]: 1 }, wait: 20 });
  await f.reset();
  const result = await f.ask('count');
  assert.ok(result.includes(reason), result);
  assert.match(f.audit(), /incomplete/);
});

test('Host is checked even for loopback connections', async t => {
  const f = await fixture(t);
  const { request } = await import('node:http');
  const status = await new Promise((resolve, reject) => {
    request(f.origin + '/new', { method: 'POST', headers: {
      host: 'untrusted.invalid', origin: f.origin, authorization: 'Bearer ' + f.code, 'content-type': 'application/json',
    } }, res => resolve(res.statusCode)).on('error', reject).end('{}');
  });
  assert.equal(status, 403);
  assert.equal(f.requests.length, 0);
});

test('disconnect cancels work and removes session data', async t => {
  const f = await fixture(t, { wait: 200 });
  const { revision } = await f.reset();
  const response = await f.post('/ask', { revision, question: 'start' });
  await response.body.cancel();
  await new Promise(resolve => setTimeout(resolve, 450));
  assert.equal(f.bodies.length, 0);
  assert.match(f.audit(), /connection_closed/);
  assert.deepEqual(readdirSync(f.dir), ['audit']);
});

test('web STS uses only the guarded transport and shares the request budget', async t => {
  const f = await fixture(t, { sts: true, calls: [verify], budgets: { maxS3Requests: 2 } });
  await f.reset();
  const result = await f.ask('check');
  assert.match(result, /s3_request_budget_exhausted/);
  assert.match(result, /"s3Requests":2/);
  assert.equal(f.requests.length, 2);
  assert.doesNotMatch(f.audit() + result + f.bodies.join(), /TEMPACCESSKEY|TEMPSECRET|TEMPTOKEN/);
});

for (const api of ['responses', 'anthropic']) test(api + ' uses fixed endpoint and auth only', async t => {
  const f = await fixture(t, { api });
  const localFetch = globalThis.fetch;
  const attempts = [];
  t.mock.method(globalThis, 'fetch', (url, init) => {
    if (url.startsWith(f.origin)) return localFetch(url, init);
    attempts.push({ url, ...init });
    return new Response(key, { status: 400 });
  });
  await f.reset();
  const result = await f.ask('question');
  assert.equal(attempts.length, 1, result);
  const [{ url, headers, body, redirect }] = attempts;
  assert.equal(redirect, 'error');
  assert.equal(url, api === 'responses' ? 'https://api.openai.com/v1/responses' : 'https://api.anthropic.com/v1/messages');
  if (api === 'responses') assert.equal(headers.authorization, 'Bearer ' + key);
  else assert.equal(headers['x-api-key'], key);
  assert.match(body, /question/);
  assert.ok(!(body + result + f.audit()).includes(key));
});

test('ending a conversation removes both state and scratch and revokes its revision', async t => {
  const f = await fixture(t);
  const { revision } = await f.reset();
  await f.ask('MARKER');
  const state = readdirSync(f.dir).find(name => name.startsWith('storage-chat-'));
  assert.equal(statSync(f.dir + '/' + state).mode & 0o077, 0);
  assert.equal((await f.post('/end', { revision })).status, 204);
  assert.deepEqual(readdirSync(f.dir), ['audit']);
  assert.equal((await f.post('/ask', { revision, question: 'again' })).status, 400);
  assert.doesNotMatch(f.audit(), /MARKER/);
});

test('elapsed time is cumulative and stops a tool before further reads', async t => {
  let ms = 0;
  const f = await fixture(t, { calls: [null, verify], budgets: { executionMs: 10000 },
    now: () => ms, onRequest: () => { ms += 6000; } });
  await f.reset();
  assert.match(await f.ask('start'), /"executionMs":6000/);
  assert.match(await f.ask('check'), /time limit/);
  assert.match(await f.ask('again'), /incomplete/);
  assert.equal(f.requests.length, 2);
  assert.equal(f.bodies.length, 2);
});

test('web startup accepts config profiles and never mixes AWS credential sources', async () => {
  const { profileSource } = await import('../src/web.mjs');
  const configFile = { demo: { aws_access_key_id: 'id', aws_secret_access_key: 'secret', aws_session_token: 'temporary' } };
  assert.deepEqual(profileSource('demo', { configFile, credentialsFile: {} }),
    { accessKeyId: 'id', secretAccessKey: 'secret', sessionToken: 'temporary' });
  const credentialsFile = { demo: { aws_access_key_id: 'other' } };
  assert.equal(profileSource('demo', { configFile, credentialsFile }).secretAccessKey, undefined);
});

function mockResponses(t, f, respond) {
  const local = globalThis.fetch;
  const bodies = [];
  t.mock.method(globalThis, 'fetch', (url, init) => {
    if (url.startsWith(f.origin)) return local(url, init);
    assert.equal(url, 'https://api.openai.com/v1/responses');
    bodies.push(JSON.parse(init.body));
    const events = respond(bodies.length);
    return new Response(events.map(event =>
      'event: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n').join(''),
    { headers: { 'content-type': 'text/event-stream' } });
  });
  return bodies;
}

function completedItem(item, deltas) {
  const response = { id: 'resp_' + item.id, object: 'response', model: 'fixture' };
  return [
    { type: 'response.created', response: { ...response, status: 'in_progress', output: [] } },
    { type: 'response.output_item.added', output_index: 0, item: { ...item, status: 'in_progress',
      ...(item.type === 'message' ? { content: [] } : { arguments: '' }) } },
    ...deltas.map(delta => ({ output_index: 0, item_id: item.id, ...delta })),
    { type: 'response.output_item.done', output_index: 0, item },
    { type: 'response.completed', response: { ...response, status: 'completed', output: [item],
      usage: { input_tokens: 250, output_tokens: 50, total_tokens: 300 } } },
  ];
}

test('Responses streams a ZIP tool call and receives measured counts and bytes', async t => {
  const { syntheticWeb } = await import('./live-web.mjs');
  const f = await syntheticWeb({ provider: { name: 'openai', api: 'responses' }, model: 'fixture', key, audit() {} });
  t.after(() => f.shutdown());
  const args = JSON.stringify({ extension: 'zip' });
  const text = 'storage_overview measured 2 ZIP files totalling 2.25 MB';
  const bodies = mockResponses(t, f, n => n === 1 ? completedItem({
    type: 'function_call', id: 'fc_1', call_id: 'call_1', name: overview[0], arguments: args, status: 'completed',
  }, [{ type: 'response.function_call_arguments.delta', delta: args },
    { type: 'response.function_call_arguments.done', arguments: args }]) : completedItem({
    type: 'message', id: 'msg_1', role: 'assistant', status: 'completed',
    content: [{ type: 'output_text', text, annotations: [] }],
  }, [{ type: 'response.output_text.delta', content_index: 0, delta: text },
    { type: 'response.output_text.done', content_index: 0, text }]));
  const post = (path, data) => fetch(f.origin + path, { method: 'POST',
    headers: { origin: f.origin, authorization: 'Bearer ' + f.code, 'content-type': 'application/json' },
    body: JSON.stringify(data) });
  const { revision } = await (await post('/new', {})).json();
  const result = await (await post('/ask', { revision, question: 'How many zip files are there and how big are they in MB?' })).text();
  assert.equal(bodies[0].stream, true);
  assert.match(result, /"name":"zip","objects":2,"bytes":2250000/, result);
  assert.match(result, /"megabytes":2[.]25/);
  assert.ok(result.includes(text), result);
  assert.doesNotMatch(bodies[1].input.find(item => item.type === 'function_call_output').output, /a[.]zip/);
  assert.equal(bodies.length, 2);
  assert.match(bodies[1].input.find(item => item.type === 'function_call_output').output, /2250000/);
  assert.match(result, /"s3Requests":1/);
});

test('Responses output cap stops the turn without leaking provider details', async t => {
  const f = await fixture(t, { api: 'responses' });
  const bodies = mockResponses(t, f, () => [
    { type: 'response.incomplete', response: { id: 'resp_1', status: 'incomplete',
      incomplete_details: { reason: 'max_output_tokens' }, output: [], metadata: { note: 'RAW-SECRET' } } },
  ]);
  await f.reset();
  const result = await f.ask('count ZIP files');
  assert.equal(bodies.length, 1);
  assert.equal(bodies[0].max_output_tokens, 1536);
  assert.match(result, /output token limit/, result);
  assert.doesNotMatch(result + f.audit(), /RAW-SECRET/);
});

test('terminal reasons are distinct and exclude arbitrary provider text', async () => {
  const { runProblem } = await import('../src/investigation.mjs');
  assert.equal(runProblem({ status: 'completed', finalOutput: '  ' }), 'agent_returned_no_answer');
  assert.equal(runProblem({ status: 'failed', limitReached: {} }), 'agent_limit_reached');
  for (const status of ['cancelled', 'interrupted', 'failed'])
    assert.equal(runProblem({ status, failure: key, providerError: { category: key } }), 'agent_' + status);
  assert.equal(runProblem({ status: 'failed', providerError: { category: 'invalid_response' } }), 'provider_invalid_response');
});

for (const [event, reason] of [
  [{ type: 'response.failed', response: { error: { code: 'insufficient_quota', message: 'PRIVATE-DETAIL' } } }, 'provider_quota_exhausted'],
  [{ type: 'error', code: 'server_error', message: 'PRIVATE-DETAIL' }, 'provider_server_error'],
  [{ type: 'error', error: { code: 'PRIVATE-DETAIL' } }, 'provider_stream_error'],
]) test('Responses maps streamed failures to ' + reason, async t => {
  const f = await fixture(t, { api: 'responses' });
  const bodies = mockResponses(t, f, () => [event]);
  await f.reset();
  const result = await f.ask('count ZIP files');
  assert.equal(bodies.length, 1);
  assert.ok(result.includes(reason.replaceAll('_', ' ')), result);
  assert.ok(f.audit().includes(reason));
  assert.doesNotMatch(result + f.audit(), /PRIVATE-DETAIL/);
});

for (const [error, reason] of [
  [{ code: 'insufficient_quota' }, 'provider_quota_exhausted'],
  [{ type: 'insufficient_quota', code: 'credit_balance_exhausted' }, 'provider_credit_balance_exhausted'],
  [{ code: 'rate_limit_exceeded' }, 'provider_rate_limit'],
  [{ code: 'UNTRUSTED' }, 'provider_rate_or_quota_limit'],
]) test('HTTP 429 reports ' + reason + ' without disclosing provider details', async t => {
  const f = await fixture(t, { api: 'responses' });
  const local = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (url, init) => url.startsWith(f.origin) ? local(url, init)
    : Response.json({ error: { ...error, message: 'PRIVATE-DETAIL' } }, { status: 429 }));
  await f.reset();
  const result = await f.ask('ZIP count');
  assert.ok(result.trim().split('\n').map(JSON.parse).some(event => event.reason === reason), result);
  assert.doesNotMatch(result + f.audit(), /PRIVATE-DETAIL|UNTRUSTED/);
});

test('startup quota blocks questions before storage, survives reset and allows one authenticated retry', async t => {
  const probes = [];
  const f = await fixture(t, { api: 'responses', probe: async (url, init) => {
    probes.push({ url, ...init });
    return Response.json({ error: { code: 'insufficient_quota', message: 'PRIVATE-DETAIL' } }, { status: 429 });
  } });
  const first = await f.reset();
  assert.match(first.warning.title, /quota exhausted/);
  assert.doesNotMatch(JSON.stringify(first), /No API credit remaining|PRIVATE-DETAIL|CANARY/);
  const { revision, warning } = await f.reset();
  assert.deepEqual(warning, first.warning);
  assert.equal((await f.post('/ask', { revision, question: 'list files' })).status, 400);
  assert.equal((await f.post('/retry', { revision: first.revision })).status, 400);
  assert.equal((await f.post('/retry', { revision }, { authorization: 'Bearer invalid' })).status, 403);
  assert.equal(probes.length, 1);
  assert.equal(probes[0].url, 'https://api.openai.com/v1/responses');
  assert.equal(probes[0].redirect, 'error');
  assert.deepEqual(JSON.parse(probes[0].body), { model: 'fixture', input: 'Reply OK.', max_output_tokens: 16, store: false });
  assert.equal((await f.post('/retry', { revision })).status, 200);
  assert.equal((await f.post('/retry', { revision })).status, 400);
  assert.equal(probes.length, 2);
  assert.deepEqual(f.requests, []);
  assert.doesNotMatch(f.audit(), /PRIVATE-DETAIL|CANARY/);
});

for (const [status, code, title] of [
  [429, 'unknown', 'API request limited'], [429, 'rate_limit_exceeded', 'Temporary API rate limit'],
  [401, '', 'API access denied'], [404, 'model_not_found', 'Model unavailable'],
  [400, 'credit_balance_exhausted', 'No API credit remaining'], [0, '', 'Could not confirm API access'],
]) test('startup distinguishes ' + title, async t => {
  const f = await fixture(t, { api: 'anthropic', probe: async () => {
    if (!status) throw new Error('PRIVATE-DETAIL');
    return Response.json({ error: { code } }, { status });
  } });
  const { warning } = await f.reset();
  assert.equal(warning.title, 'Anthropic — ' + title + '.');
  assert.deepEqual(f.requests, []);
});

test('costed approval is scoped, single-use and required before each excess read', { timeout: 15000 }, async t => {
  const f = await fixture(t, { calls: [verify], budgets: { maxDownloadBytes: 0 } });
  const { revision } = await f.reset();
  const response = await f.post('/ask', { revision, question: 'verify' });
  let approvals = 0, pending = '', usage;
  for await (const data of response.body.pipeThrough(new TextDecoderStream())) {
    const lines = (pending + data).split('\n');
    pending = lines.pop();
    for (const line of lines) {
      const event = JSON.parse(line);
      if (event.usage) usage = event.usage;
      if (!event.approval) continue;
      const q = event.approval;
      assert.equal(q.size, content.length);
      assert.equal(q.usd, content.length / 1e9 * 0.12 + 0.01 / 1000);
      assert.equal(f.requests.length, approvals + 1);
      const decide = async (body, headers) => (await f.post('/download-decision', body, headers)).status;
      const input = { id: q.id, revision, allow: approvals++ === 0 };
      assert.equal(await decide(input, { authorization: 'Bearer wrong' }), 403);
      for (const override of [{ revision: 'stale' }, { id: 'other' }, { allow: 1 }, { limit: 1e9 }])
        assert.equal(await decide({ ...input, ...override }), 409);
      assert.equal(await decide(input), 204);
      assert.equal(await decide(input), 409);
    }
  }
  assert.equal(approvals, 2);
  assert.equal(usage.downloadedBytes, content.length);
  assert.equal(f.requests.length, 2);
  assert.match(f.audit(), /"decision":"approved"/);
  assert.match(f.audit(), /"decision":"declined"/);
});

test('transfer threshold pauses even below the download limit and disconnect cancels the read', { timeout: 15000 }, async t => {
  const f = await fixture(t, { calls: [verify], budgets: { transferBytes: 5_000_000 },
    objects: ['one', 'two'].map(name => ({ name, size: 100_000_000 })) });
  const { revision } = await f.reset();
  const response = await f.post('/ask', { revision, question: 'verify' });
  let received = '';
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    received += chunk;
    if (received.includes('"approval"')) break;
  }
  assert.match(received, /"approval"/);
  for (let i = 0; i < 50 && !f.audit().includes('"cancelled"'); i++)
    await new Promise(resolve => setTimeout(resolve, 50));
  assert.match(f.audit(), /"decision":"cancelled"/);
  assert.deepEqual(f.requests, ['/']);
});

test('download estimates use local rates and include nonstandard retrieval', async () => {
  const { downloadRates, downloadApproval } = await import('../src/download-approval.mjs');
  assert.throws(() => downloadRates({ S3_EGRESS_USD_PER_GB: '-1' }));
  const rates = downloadRates({ S3_EGRESS_USD_PER_GB: '0.1', S3_RETRIEVAL_USD_PER_GB: '0.02', S3_GET_USD_PER_1000: '0.002' });
  const gate = downloadApproval({ rates, audit() {}, region: 'eu-west-1', signal: () => new AbortController().signal,
    emit({ approval }) {
      assert.ok(Math.abs(approval.usd - 0.240002) < 1e-9);
      gate.decide(approval.id, true);
    } });
  await gate.request({ storageClass: 'STANDARD_IA', size: 2e9 }, {});
});

test('multi-megabyte responses need no decision or extra request', { timeout: 15000 }, async t => {
  const f = await fixture(t, { api: 'responses' });
  const text = 'Synthetic answer';
  const bodies = mockResponses(t, f, () => completedItem({
    type: 'message', id: 'msg_large', role: 'assistant', status: 'completed',
    content: [{ type: 'output_text', text, annotations: [] }],
  }, [{ type: 'response.output_text.delta', content_index: 0, delta: text, padding: 'x'.repeat(3 * 1024 * 1024) },
    { type: 'response.output_text.done', content_index: 0, text }]));
  const { limits } = await f.reset();
  assert.equal(limits.responseBytes, 16 * 1024 * 1024);
  const output = await f.ask('Show the answer');
  assert.doesNotMatch(output, /"approval"/);
  assert.equal(bodies.length, 1);
  assert.equal(f.requests.length, 1);
  assert.ok(output.includes(text));
  const usage = JSON.parse(output.trim().split('\n').at(-1)).usage;
  const size = f.audit().trim().split('\n').map(JSON.parse).find(e => e.event === 'provider_response_size').bytes;
  assert.ok(size > 3 * 1024 * 1024 && size < limits.responseBytes);
  assert.equal(usage.transferReserved, 4 * 1024 * 1024 + usage.inputReserved + size);
  assert.doesNotMatch(f.audit(), /Synthetic answer|xxxx/);
});

test('oversized stream is refused above the safety ceiling', async t => {
  const f = await fixture(t, { api: 'responses', budgets: { responseBytes: 80 } });
  mockResponses(t, f, () => [{ type: 'error', message: 'PRIVATE-DETAIL'.repeat(100) }]);
  await f.reset();
  const result = await f.ask('check');
  assert.match(result, /model_response_payload_limit/);
  assert.doesNotMatch(result, /PRIVATE-DETAIL|"approval"/);
});

test('automatic buffering cannot bypass the cumulative transfer budget', async t => {
  const f = await fixture(t, { api: 'responses', budgets: { transferBytes: 4600000 } });
  mockResponses(t, f, () => [{ type: 'error', message: 'x'.repeat(500000) }]);
  await f.reset();
  const result = await f.ask('check');
  assert.match(result, /transfer_limit/);
  assert.doesNotMatch(result, /"approval"|xxxx/);
});

test('the response byte limit is inclusive across chunks', async () => {
  const { boundedBody } = await import('../src/provider.mjs');
  const chunks = [Buffer.from('ab'), Buffer.from('cd')];
  assert.equal(await boundedBody(chunks, 4), 'abcd');
  const received = [];
  await assert.rejects(boundedBody(chunks, 3, 'payload_limit', n => received.push(n)), { code: 'payload_limit' });
  assert.deepEqual(received, [2, 4]);
});
