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
  await page.click('#createManifest'); await see('Manifest v1 · schema 1 · 1 occurrences');
  await see('SHA-256');
  await see('1 unresolved, 2 blockers, approval blocked');
  assert.equal(await page.$eval('#migrationApproval',element=>element.hidden),true);
  assert.equal(app.requests.length,requestsBeforeManifest);
  assert.equal(await page.evaluate(()=>Boolean(window.hacked)),false);
  await page.click('#classify');
  await see('The saved plan was invalidated because its supporting evidence changed');
  assert.equal(await page.$eval('#createManifest',element=>element.hidden),true);
  assert.equal(await page.$eval('#manifestItems',element=>element.children.length),0);
});

test('Firefox asks for explicit approval of the current manifest without executing it', {timeout:90000}, async t => {
  const {default:puppeteer}=await import(process.env.PUPPETEER_MODULE||'puppeteer-core');
  const root=mkdtempSync(join(tmpdir(),'manifest-approval-browser-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const app=await fixture(t,{missionRoot:root,destination:'target-demo',calls:[overview,null],
    objects:Array.from({length:51},(_,index)=>({name:index===0?'<img src=x onerror="window.hacked=1">.txt':`notes-${index}.txt`,size:index+10}))});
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
  for(const [button,next] of [['#scan','#assess'],['#assess','#verify'],['#verify','#classify']]) {
    await page.click(button); await page.waitForSelector(next+':enabled');
  }
  await page.click('#classify'); await page.waitForSelector('#buildPlan:enabled');
  await page.click('#buildPlan'); await see('Ready for manifest generation');
  const before=app.requests.length, modelCalls=app.bodies.length;
  await page.click('#createManifest'); await see('51 occurrences');
  await see('Approve SHA-256');
  await see('s3://demo-bucket/team/');
  await see('s3://target-demo');
  assert.ok(await page.$eval('#migrationApproval',element=>!element.hidden));
  assert.ok(await page.$eval('#manifestMore',element=>!element.hidden));
  await page.click('#manifestMore');
  await page.waitForFunction(()=>document.querySelectorAll('#manifestItems li').length===51);
  await see('evidence [');
  assert.equal(await page.evaluate(()=>Boolean(window.hacked||document.querySelector('#manifestItems img'))),false);
  await see('<img src=x onerror="window.hacked=1">.txt');
  await page.click('#approveManifest');
  await see('Manifest approved · record');
  await see('Manifest approved for SPEC-011');
  assert.equal(app.requests.length,before);
  assert.equal(app.bodies.length,modelCalls);
});

test('Firefox presents a specific planning question and keeps its answer separate from evidence', {timeout:90000}, async t => {
  const {default:puppeteer}=await import(process.env.PUPPETEER_MODULE||'puppeteer-core');
  const root=mkdtempSync(join(tmpdir(),'planning-question-browser-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  let id;
  const reply=()=>id ? JSON.stringify({folders:[{path:'projects/alpha',rationale:'Source paths show project material.',occurrenceIds:[id]}],
    mappings:[{id,destinationPath:'projects/alpha/notes.txt',rationale:'Preserve the source occurrence under its project.'}],
    questions:[{id:'project-purpose',question:'Should alpha remain separate from other project folders?',
      why:'Your answer decides whether these occurrences should share a target project folder.',occurrenceIds:[id]}]}) : JSON.stringify({folders:[],mappings:[],questions:[]});
  const app=await fixture(t,{missionRoot:root,destination:'target-demo',calls:[overview,null],reply,objects:[{name:'alpha/notes.txt',size:12}]});
  let info=await app.reset();
  for(const path of ['/scan','/assess','/verify','/classify']) await (await app.post(path,{revision:info.revision})).text();
  id=(await (await app.post('/plan',{revision:info.revision,updates:[]})).json()).items[0].id;
  info=await app.reset();
  const browser=await puppeteer.launch({browser:'firefox',executablePath:process.env.FIREFOX,headless:true,args:['-no-remote','-new-instance']});
  t.after(()=>browser.close());
  const page=await browser.newPage(); page.setDefaultTimeout(15000);
  const apiResponses=[];
  page.on('response',response=>{if(new URL(response.url()).pathname.startsWith('/plan')) apiResponses.push([new URL(response.url()).pathname,response.status()]);});
  const see=async value=>{
    try {await page.waitForFunction(text=>document.body.innerText.includes(text),{},value);}
    catch {assert.fail(`Missing ${value}. Page text was ${await page.evaluate(()=>document.body.innerText)}`);}
  };
  await page.goto(app.origin); await page.type('#code',app.code); await page.click('#login button');
  await see('Ready for manifest generation'); await page.waitForFunction(()=>!document.querySelector('#suggestPlan').hidden);
  await page.click('#suggestPlan'); await see('Should alpha remain separate from other project folders?');
  await see('Your answer decides whether these occurrences should share a target project folder.');
  try { await page.waitForSelector('.planningQuestion textarea'); }
  catch { assert.fail(`Question form was not rendered. Page text was ${await page.evaluate(()=>document.body.innerText)}`); }
  await page.type('.planningQuestion textarea','Keep alpha separate.');
  await page.click('.planningQuestion button');
  await page.waitForFunction(()=>document.querySelector('#suggestionStatus').textContent.includes('Refining suggestions'));
  await page.waitForFunction(()=>!document.querySelector('#suggestPlan').disabled);
  try { await see('1 saved planning-context answers'); }
  catch { assert.fail(`Planning API responses ${JSON.stringify(apiResponses)}. ${await page.evaluate(()=>document.body.innerText)}`); }
  await page.click('#planningContextDetails summary'); await see('Keep alpha separate.');
  assert.equal(await page.$eval('#planningContextDetails',element=>element.hidden),false);
});

test('Firefox pages through and saves mappings beyond the first 100 occurrences', {timeout:90000}, async t => {
  const {default:puppeteer}=await import(process.env.PUPPETEER_MODULE||'puppeteer-core');
  const root=mkdtempSync(join(tmpdir(),'planning-pages-browser-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const app=await fixture(t,{missionRoot:root,destination:'target-demo',calls:[overview,null],reply:JSON.stringify({folders:[],mappings:[],questions:[]}),
    objects:Array.from({length:101},(_,index)=>({name:`records/item-${String(index).padStart(3,'0')}.txt`,size:index+1}))});
  let info=await app.reset();
  for(const path of ['/scan','/assess','/verify','/classify']) await (await app.post(path,{revision:info.revision})).text();
  await (await app.post('/plan',{revision:info.revision,updates:[]})).text();
  info=await app.reset();
  const browser=await puppeteer.launch({browser:'firefox',executablePath:process.env.FIREFOX,headless:true,args:['-no-remote','-new-instance']});
  t.after(()=>browser.close());
  const page=await browser.newPage(); page.setDefaultTimeout(15000);
  await page.goto(app.origin); await page.type('#code',app.code); await page.click('#login button');
  await page.waitForFunction(()=>!document.querySelector('#buildPlan').hidden);
  await page.click('#buildPlan'); await page.waitForFunction(()=>!document.querySelector('#planPageNext').hidden);
  await page.click('#suggestPlan');
  await page.waitForFunction(()=>document.querySelector('#suggestionStatus').textContent.includes('suggestions cover every occurrence page'));
  assert.match(await page.$eval('#suggestionScope',element=>element.textContent),/2 of 2 pages suggested/);
  await page.click('#planPagePrevious');
  await page.$eval('.planPath',element=>{element.value='draft/first.txt';element.dispatchEvent(new Event('input',{bubbles:true}));});
  await page.click('#planPageNext');
  assert.match(await page.$eval('#planningItems li label',element=>element.textContent),/item-100\.txt/);
  await page.$eval('.planPath',element=>{element.value='organized/final.txt';element.dispatchEvent(new Event('input',{bubbles:true}));});
  await page.click('#planPagePrevious');
  assert.equal(await page.$eval('.planPath',element=>element.value),'draft/first.txt');
  await page.click('#planPageNext'); await page.click('#savePlan');
  await page.waitForFunction(()=>document.querySelector('#suggestionStatus').textContent.includes('Saved changes for these occurrences'));
  assert.equal(await page.$eval('.planPath',element=>element.value),'organized/final.txt');
});

test('Firefox starts an approved synthetic migration and shows execution checkpoints', {timeout:90000}, async t => {
  const {default:puppeteer}=await import(process.env.PUPPETEER_MODULE||'puppeteer-core');
  const {createHash}=await import('node:crypto');
  const {Readable}=await import('node:stream');
  const root=mkdtempSync(join(tmpdir(),'migration-browser-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const body=Buffer.from('browser migration fixture');
  const sha256=createHash('sha256').update(body).digest('hex');
  const saved=new Map(), writes=[];
  let hashes=0;
  const hashStarted=[];
  const migrationAdapters={
    source:{async hash(item,signal){
      hashes++;
      if(hashes<=2){let started;const began=new Promise(resolve=>{started=resolve;});hashStarted.push(began);started();
        await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));}
      return {size:item.expandedSize,sha256};
    },async transfer(item,signal,put){
      signal.throwIfAborted();await put(Readable.from([body]));return {size:body.length,sha256};}},
    destination:{async inspect(key){return saved.has(key)?{size:saved.get(key).length}:null;},
      async hash(key){return {size:saved.get(key).length,sha256:createHash('sha256').update(saved.get(key)).digest('hex')};},
      async putIfAbsent(key,stream){const chunks=[];for await(const chunk of stream)chunks.push(chunk);
        assert.equal(saved.has(key),false);saved.set(key,Buffer.concat(chunks));writes.push(key);}},
  };
  const reconciliationAdapter={async list(){return [...saved].map(([key,value])=>({key,size:value.length,etag:'"target"'}));},
    async hash(key){const value=saved.get(key);return {size:value.length,sha256:createHash('sha256').update(value).digest('hex')};}};
  const app=await fixture(t,{missionRoot:root,destination:'target-demo',migrationAdapters,reconciliationAdapter,calls:[overview,null],
    objects:[{name:'notes.txt',size:body.length}]});
  const browser=await puppeteer.launch({browser:'firefox',executablePath:process.env.FIREFOX,headless:true,args:['-no-remote','-new-instance']});
  t.after(()=>browser.close());
  const page=await browser.newPage();page.setDefaultTimeout(15000);
  const see=async value=>{
    try{await page.waitForFunction(text=>document.body.innerText.includes(text),{},value);}
    catch{assert.fail(`Missing ${value}. Page text was ${await page.evaluate(()=>document.body.innerText)}`);}
  };
  await page.goto(app.origin);await page.type('#code',app.code);await page.click('#login button');await see('fixture may receive');
  await page.click('#scan');await page.waitForSelector('#assess:enabled');
  await page.click('#assess');await page.waitForSelector('#verify:enabled');
  await page.click('#verify');await page.waitForSelector('#classify:enabled');
  await page.click('#classify');await page.waitForSelector('#buildPlan:enabled');
  await page.click('#buildPlan');await see('Ready for manifest generation');
  await page.click('#createManifest');await see('1 occurrences');
  await page.click('#approveManifest');await see('Manifest approved · record');
  await page.waitForSelector('#startMigration:enabled');
  await page.click('#startMigration');
  await hashStarted[0];
  await page.waitForFunction(()=>!document.querySelector('#pauseMigration').hidden);
  await page.click('#pauseMigration');
  await see('Migration is paused.');
  assert.equal(writes.length,0);
  await page.click('#startMigration');
  await hashStarted[1];
  await page.waitForFunction(()=>!document.querySelector('#cancelMigration').hidden);
  await page.click('#cancelMigration');
  await see('Migration was cancelled.');
  assert.equal(writes.length,0);
  await page.click('#startMigration');
  await see('All approved operations have execution checkpoints. SPEC-012 verification is still required.');
  await see('1 completed');
  assert.equal(writes.length,1);
  assert.equal(await page.evaluate(()=>document.querySelector('#migrationExecution').hidden),false);
  await page.waitForSelector('#startReconciliation:enabled');
  await page.click('#startReconciliation');
  await see('Destination integrity and manifest accounting are verified.');
  await see('VERIFIED COMPLETE');
  await see('1 objects verified');
  assert.equal(await page.$eval('#reconciliation',element=>element.hidden),false);
  await app.shutdown();
});
