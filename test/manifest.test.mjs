import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { canonicalManifest, generateManifest, manifestPage } from '../src/manifest.mjs';

test('canonical manifests sort object keys and review pages have stable bounded ordering', () => {
  assert.equal(canonicalManifest({z:1,a:{y:2,x:3}}),canonicalManifest({a:{x:3,y:2},z:1}));
  const manifest={digest:'a'.repeat(64),version:2,schemaVersion:1,totals:{logicalOccurrences:51},estimates:{cost:{available:false}},
    roots:[],occurrences:Array.from({length:51},(_,i)=>({occurrenceId:String(i).padStart(2,'0')}))};
  const first=manifestPage(manifest,0),second=manifestPage(manifest,1);
  assert.equal(first.items.length,50);
  assert.equal(first.more,true);
  assert.equal(second.items.length,1);
  assert.equal(second.more,false);
  assert.equal(second.items[0].occurrenceId,'50');
  assert.throws(()=>manifestPage(manifest,2));
});

test('manifest size limit fails before returning a partial artifact', () => {
  const roots=Array.from({length:2400},(_,index)=>({id:`root-${index}`,type:'file',path:`${index}-`+'x'.repeat(1400),
    source:{key:`object-${index}`,size:0}}));
  const state={pages:1,count:roots.length,bytes:0,fingerprint:'basis',global:null,classification:null,formats:null,zip:null};
  const planItems=Object.fromEntries(roots.map(root=>[createHash('sha256').update(JSON.stringify([root.id,null,null])).digest('hex'),
    {disposition:'preserve',destinationPath:root.path,rationale:'Preserve.',unresolvedReason:null}]));
  const mission={state,recheck:false,logicalPage:()=>roots,evidence:()=>{throw new Error('unexpected evidence read');},
    globalReport:()=>({groups:[]}),classificationRows:()=>({})};
  const plan={version:1,complete:true,manifestEligible:true,items:planItems,blockers:[],basis:createHash('sha256')
    .update(JSON.stringify([state.fingerprint,state.global,state.classification,state.formats,state.zip])).digest('hex'),
    totals:{destinationBytes:0}};
  assert.throws(()=>generateManifest(mission,{bucket:'source',prefix:'',owner:'1',region:'r',destination:'target',
    destinationOwner:'1',destinationRegion:'r'},plan),error=>error.code==='manifest_size_limit');
});
