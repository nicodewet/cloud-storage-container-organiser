import test from 'node:test';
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
  const connect = async app => {
    await page.goto(app.origin);
    await page.type('#code', app.code);
    await page.click('#login button');
    await see('fixture may receive');
  };
  await connect(f);
  await see('s3://demo-bucket/team/');
  await see('fixture may receive');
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
});
