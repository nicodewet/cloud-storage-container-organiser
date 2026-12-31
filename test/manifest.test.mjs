import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalManifest, manifestPage } from '../src/manifest.mjs';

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
