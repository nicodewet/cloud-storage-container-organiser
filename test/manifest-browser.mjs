import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, overview } from './fixture.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('Firefox creates and reviews a non-ready manifest with unresolved items', {timeout:90000}, async t => {
  const {default:puppeteer}=await import(process.env.PUPPETEER_MODULE||'puppeteer-core');
  const root=mkdtempSync(join(tmpdir(),'manifest-browser-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const app=await fixture(t,{missionRoot:root,destination:'target-demo',calls:[overview,null],objects:[{name:'notes.txt',size:10}]});
  const browser=await puppeteer.launch({browser:'firefox',executablePath:process.env.FIREFOX,headless:true,args:['-no-remote','-new-instance']});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  page.setDefaultTimeout(12000);
  const see=async value=>{
    try {await page.waitForFunction(text=>document.body.innerText.includes(text),{},value);}
    catch {assert.fail(`Missing ${value}. Page text was ${await page.evaluate(()=>document.body.innerText)}`);}
  };
  await page.goto(app.origin);
  await page.type('#code',app.code); await page.click('#login button');
  await see('fixture may receive');
  await page.click('#scan'); await page.waitForSelector('#assess:enabled');
  await page.click('#assess'); await page.waitForSelector('#verify:enabled');
  await page.click('#verify'); await page.waitForSelector('#classify:enabled');
  await page.click('#classify'); await see('Planning is blocked');
  await page.click('#buildPlan'); await see('Ready for manifest generation');
  await page.waitForFunction(()=>!document.querySelector('#createManifest').hidden);
  await page.select('.planDisposition','unresolved'); await page.click('#savePlan');
  await see('Manifest available for review with blockers');
  const requestsBeforeManifest=app.requests.length;
  await page.click('#createManifest'); await see('Manifest v1 · 1 occurrences');
  await see('SHA-256');
  await see('1 unresolved, 2 blockers, approval blocked');
  assert.equal(app.requests.length,requestsBeforeManifest);
  assert.equal(await page.evaluate(()=>Boolean(window.hacked)),false);
});
