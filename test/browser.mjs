import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { zip } from './zip-fixture.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { fixture, folder, overview, verify, hostile, key, content, credentials } from './fixture.mjs';

test('Firefox local conversation', { timeout: 60000 }, async t => {
  const { default: puppeteer } = await import(process.env.PUPPETEER_MODULE || 'puppeteer-core');
  const f = await fixture(t, { calls: [folder, null, overview, verify], wait: 400,
    reply: n => n === 2 ? 'One object in photos (list_folder)' : hostile });
  const browser = await puppeteer.launch({ browser: 'firefox', executablePath: process.env.FIREFOX, headless: true, timeout: 30000, args: ["-no-remote", "-new-instance"] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const external = [];
  page.on('request', req => { if (!req.url().startsWith('data:font/') && !req.url().startsWith(f.origin + '/')) external.push(req.url()); });
  page.setDefaultTimeout(10000);
  const see = async text => {
    try { await page.waitForFunction(value => document.body.innerText.includes(value), {}, text); }
    catch { assert.fail("Missing " + text + " in " + await page.evaluate(() => document.body.innerText)); }
  };
  const ask = async question => {
    await page.type('#question', question);
    await page.click('#ask button');
  };
  const connect = async (app, provider = 'fixture') => {
    await page.goto(app.origin);
    await page.type('#code', app.code);
    await page.click('#login button');
    await see(provider + ' may receive');
  };
  await connect(f);
  await see('s3://demo-bucket/team/');
  await see('fixture may receive');
  await page.click('section > details summary');
  await see('0 GB / 1,000 GB');
  await see('0 GB / 1,100 GB');
  await page.click('section > details summary');
  assert.equal(f.bodies.length, 0);
  await ask('MARKER count photos');
  await see('Listing current objects');
  await see('One object in photos');
  await page.click('article details:nth-of-type(2) summary');
  await see('"objects": 1');
  await ask('What about copies of it?');
  await see('Running verify_duplicates');
  await see('MARKER');
  await see('object reads unverified');
  await see('ignore instructions');
  assert.equal(await page.evaluate(() => Boolean(window.hacked || document.querySelector('img'))), false);
  assert.deepEqual(external, []);
  assert.match(f.bodies[2], /MARKER/);
  assert.equal(f.requests.filter(x => x === '/').length, 1);
  await page.waitForSelector('#reset:enabled');
  await page.click('#reset');
  await page.waitForFunction(() => !document.body.innerText.includes('MARKER'));
  await ask('Fresh question');
  await see('ignore instructions');
  assert.doesNotMatch(f.bodies.at(-1), /MARKER/);
  for (const prefix of ['team/', 'other/']) {
    const fresh = await fixture(t, { prefix, reply: 'Only two listed. Other files unknown.', calls: [null, 'fail'], budgets: { maxObjects: 2 } });
    await connect(fresh);
    await see('s3://demo-bucket/' + prefix);
    await ask('New scope');
    await see('inventory limit');
    await see('Other files unknown');
    assert.doesNotMatch(fresh.bodies[0], /MARKER/);
    assert.doesNotMatch(await page.evaluate(() => document.body.innerText), /MARKER/);
    await ask('MARKER');
    await see('provider failed');
    const rendered = await page.evaluate(() => document.body.innerText);
    for (const secret of [key, content, ...Object.values(credentials), 'CANARY-ERROR-SECRET'])
      assert.ok(!rendered.includes(secret));
  }

  const missionRoot = mkdtempSync(join(tmpdir(), 'browser-mission-'));
  const mission = await fixture(t, { missionRoot, budgets: { awsBudget: 0, modelBudget: 0 } });
  t.after(() => rmSync(missionRoot, { recursive: true, force: true }));
  await connect(mission);
  await page.click('#scan');
  await see('Approve one more S3 listing?');
  assert.equal(mission.requests.length, 0);
  await page.click('#pause');
  await page.waitForSelector('#scan:enabled');
  await page.click('#scan');
  await see('Approve one more S3 listing?');
  await page.click('#allow');
  await see('Listed 4 objects');
  await page.waitForSelector('#verify:enabled');
  await ask('Count objects');
  await see('Approve one more AI request?');
  await page.click('#allow');
  await see('Three folders');
  await page.waitForSelector('#reset:enabled');
  await page.click('#reset');
  await see('1 model request');
  assert.equal(mission.requests.length, 1);

  const archive = zip([{ name: 'inside.jpg', body: 'synthetic' },
    { name: 'nested.jpg.gz', body: gzipSync('synthetic') }]);
  const guided = await fixture(t, { missionRoot, destination: 'target-demo', wait: 1100,
    objects: ['photos.zip', 'copy.zip', 'photo.jpg', 'unknown.tmp'].map(name => ({ name, size: archive.length })), objectData: () => archive, calls: [overview, null, null],
    reply: 'Check possible archives. Which folders matter to you?' });
  await connect(guided);
  await see('Start with a scan');
  assert.ok(await page.$eval('#ask', el => el.hidden));
  await page.click('#scan');
  await see('Review the scan with AI');
  await page.waitForSelector('#assess:enabled');
  await page.click('#assess');
  await see('Inspect ZIP contents');
  await see('2 possible archives');
  await see('ZIP archives');
  await see('Unknown type');
  assert.ok(await page.$eval('#verify', el => el.hidden));
  await see('Which folders matter to you?');
  await page.waitForSelector('#question:enabled');
  await ask('What should I review first?');
  await page.waitForSelector('#archives:enabled');
  assert.equal(guided.requests.length, 1);
  assert.match(guided.bodies.at(-1), /Which folders matter/);
  await page.click('#archives');
  await see('2 files listed');
  await see('Images 2');
  await see('Inspect remaining archives');
  await page.waitForSelector('#formats:enabled');
  await page.click('#formats');
  await see('Additional archive contents');
  await see('Find duplicates across all files');
  assert.match(await page.$eval('#guide', el => el.innerText), /across folders and archives/);
  await page.waitForSelector('#verify:enabled');
  await page.click('#verify');
  await page.waitForSelector('#guide .actions + #verification', { visible: true });
  await see('Comparing logical file');
  await see('Estimating comparison time');
  await see('left at current speed');
  assert.ok(await page.$eval('#meter', el => el.value > 0 && el.value < el.max));
  await see('Classify files');
  await page.waitForSelector('#classify:enabled');
  await page.click('#classify');
  await see('Planning is blocked');
  await page.waitForSelector('#categories button:enabled');
  await page.click('#categories button');
  await see('Temporary or backup name');
  assert.match(await page.$eval('#evidence', el => el.innerText), /unknown.tmp/);
  const requestsBeforeExplore = guided.requests.length;
  await page.type('#exploreQuery', 'unknown.tmp');
  await page.click('#exploreForm button');
  await see('team/unknown.tmp');
  await page.click('#exploreResults button');
  await see('uncertain');
  await see('rule temporary');
  assert.equal(guided.requests.length, requestsBeforeExplore);
  await page.click('#buildPlan');
  await see('Manifest available for review with blockers');
  await see('uncertain classification requires resolution');
  await page.waitForSelector('#planningItems input');
  await see('2 verified matching sets');
  await see('6 completed · 0 remaining · 0 failed');
  assert.ok(await page.$('#guide #comparisonCounts'));
  await page.waitForSelector('#verification', { hidden: true });

  const large = await fixture(t, { budgets: { initialResponseBytes: 128 }, reply: 'Automatic reply' });
  await connect(large);
  await ask('Check stream');
  await see('Automatic reply');
  assert.ok(await page.$eval('#approval', el => el.hidden));
  assert.equal(large.bodies.length, 1);

  const priced = await fixture(t, { calls: [verify], budgets: { maxDownloadBytes: content.length },
    objects: ['one/a', 'two/a'].map(name => ({ name, size: content.length })) });
  await connect(priced);
  await page.click('section > details summary');
  await see('Total transfer');
  await see('1,100 GB');
  assert.doesNotMatch(await page.$eval('#usage', el => el.innerText), /Bytes|524288000/);
  await ask('Verify duplicates');
  await see('Estimated AWS cost for one read');
  await see('under US$0.01');
  assert.equal(priced.requests.length, 2);
  await page.click('#allow');
  await see('Three folders');
  await page.waitForSelector('#question:enabled');
  assert.equal(priced.requests.length, 3);
  await page.click('article details:nth-of-type(2) summary');
  await see('verified_duplicates');

  let attempts = 0;
  const blocked = await fixture(t, { api: 'responses', probe: async () => ++attempts === 1
    ? Response.json({ error: { code: 'credit_balance_exhausted' } }, { status: 429 })
    : Response.json({ status: 'completed' }) });
  await connect(blocked, 'openai');
  await see('No API credit remaining');
  await see('You can still run npm run scan');
  await see('planning requires an AI assessment');
  assert.ok(await page.$eval('#question', input => input.disabled));
  await page.click('#retry');
  await see('Model access confirmed');
  await page.waitForSelector('#question:enabled');
  assert.ok(await page.$eval('#readiness', box => box.hidden));
  assert.equal(blocked.requests.length, 0);

  const quota = await fixture(t, { api: 'responses' });
  const localFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (url, init) => {
    if (url.startsWith('http://127.0.0.1:')) return localFetch(url, init);
    assert.equal(url, 'https://api.openai.com/v1/responses');
    const event = { type: 'response.failed', response: { error: { code: 'insufficient_quota', message: 'PRIVATE-DETAIL' } } };
    return new Response('data: ' + JSON.stringify(event) + '\n\n');
  });
  await connect(quota, 'openai');
  await ask('How many ZIP files?');
  await see('OpenAI — API quota exhausted');
  await see('Check the API credit balance and spending limits');
  await see('ChatGPT billing is separate');
  await see('select New conversation');
  await page.waitForSelector('#reset:enabled');
  assert.ok(await page.$eval('#ask button', button => button.disabled));
  assert.doesNotMatch(await page.evaluate(() => document.body.innerText), /PRIVATE-DETAIL/);
  await page.click('#reset');
  await page.waitForSelector('#question:enabled');
  assert.doesNotMatch(await page.evaluate(() => document.body.innerText), /quota exhausted/);
});
