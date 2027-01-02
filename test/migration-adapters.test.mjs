import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { zip } from './zip-fixture.mjs';
import { inspectZip } from '../src/zip.mjs';
import { decodeArchive } from '../src/formats.mjs';
import { createMigrationAdapters } from '../src/migration-adapters.mjs';

const payload=zip([{name:'folder/file.txt',body:'selected logical content',method:8}]);
const logical=Buffer.from('selected logical content');
const sha256=createHash('sha256').update(logical).digest('hex');
function tar(name,data){
  const h=Buffer.alloc(512),body=Buffer.from(data);
  h.write(name);h.write('0000644',100);h.write(body.length.toString(8).padStart(11,'0'),124);
  h.fill(32,148,156);h.write('0',156);h.write('ustar',257);h.write('00',263);
  h.write(h.reduce((n,x)=>n+x,0).toString(8).padStart(6,'0')+'\0 ',148);
  return Buffer.concat([h,body,Buffer.alloc((512-body.length%512)%512+1024)]);
}

test('migration source adapter streams only the selected nested ZIP member with CRC and size checks', async () => {
  const root={id:'root-1',type:'zip',path:'backup.zip',source:{key:'team/backup.zip',size:payload.length,etag:'"saved-etag"'}};
  const report=await inspectZip(root,(start,length)=>Promise.resolve(payload.subarray(start,start+length)),new AbortController().signal);
  const mission={state:{pages:1,zip:{done:1}},logicalPage:()=>[root],evidence:(kind,index)=>{
    assert.equal(kind,'zip'); assert.equal(index,0); return report;
  }};
  const bucket={async range(object,start,length){
    assert.equal(object.key,root.source.key);
    return payload.subarray(start,start+length);
  }};
  const adapters=createMigrationAdapters({mission,bucket,destination:{},scope:{prefix:'team/'}});
  const item={operation:'extract_archive_member',sourceObjectId:root.id,source:root.source,
    entryReference:[0,null],originalPath:'backup.zip/folder/file.txt',expandedSize:logical.length};
  assert.deepEqual(await adapters.source.hash(item,new AbortController().signal),{size:logical.length,sha256});
  let copied=Buffer.alloc(0);
  const result=await adapters.source.transfer(item,new AbortController().signal,async stream=>{
    const chunks=[]; for await(const chunk of stream) chunks.push(chunk); copied=Buffer.concat(chunks);
  });
  assert.deepEqual(copied,logical);
  assert.deepEqual(result,{size:logical.length,sha256});
});

test('packaged document members are preserved byte-for-byte as logical files', async () => {
  const document=Buffer.from([0x50,0x4b,0x03,0x04,0,1,2,3,4,5,6,7]);
  const archiveBytes=zip([{name:'reports/final.docx',body:document}]);
  const root={id:'root-package',type:'zip',path:'backup.zip',source:{key:'team/backup.zip',size:archiveBytes.length,etag:'"package-etag"'}};
  const report=await inspectZip(root,(start,length)=>Promise.resolve(archiveBytes.subarray(start,start+length)),new AbortController().signal);
  const index=report.entries.findIndex(row=>row.path==='reports/final.docx');
  const mission={state:{pages:1,zip:{done:1}},logicalPage:()=>[root],evidence:()=>report};
  const bucket={async range(_source,start,length){return archiveBytes.subarray(start,start+length);}};
  const adapters=createMigrationAdapters({mission,bucket,destination:{},scope:{prefix:'team/'}});
  const item={operation:'extract_archive_member',sourceObjectId:root.id,source:root.source,
    entryReference:[index,null],originalPath:'backup.zip/reports/final.docx',expandedSize:document.length};
  assert.deepEqual(await adapters.source.hash(item,new AbortController().signal),
    {size:document.length,sha256:createHash('sha256').update(document).digest('hex')});
  let output=Buffer.alloc(0);
  await adapters.source.transfer(item,new AbortController().signal,async stream=>{
    const chunks=[];for await(const chunk of stream)chunks.push(chunk);output=Buffer.concat(chunks);
  });
  assert.deepEqual(output,document);
});

test('migration source adapter rejects stale source ETags before extraction', async () => {
  const root={id:'root-1',type:'zip',path:'backup.zip',source:{key:'team/backup.zip',size:payload.length,etag:'"saved-etag"'}};
  const mission={state:{pages:1,zip:{done:1}},logicalPage:()=>[root],evidence:()=>({entries:[]})};
  const adapters=createMigrationAdapters({mission,bucket:{},destination:{},scope:{prefix:'team/'}});
  const item={operation:'extract_archive_member',sourceObjectId:root.id,source:{...root.source,etag:'"different"'},
    entryReference:[0,null],originalPath:'backup.zip/file.txt',expandedSize:1};
  await assert.rejects(adapters.source.hash(item,new AbortController().signal),error=>error.code==='source_identity_changed');
});

test('migration source adapter extracts reviewed sequential members from direct and ZIP-contained archives', async () => {
  const archive=tar('folder/file.txt',logical);
  const direct={id:'root-direct',type:'archive',path:'backup.tar',source:{key:'team/backup.tar',size:archive.length,etag:'"direct"'}};
  const directReport={root:direct.id,index:null,...await decodeArchive(archive,'backup.tar',0,new AbortController().signal),depth:0};
  const nestedBytes=zip([{name:'folder/backup.tar',body:archive}]);
  const nested={id:'root-nested',type:'zip',path:'backup.zip',source:{key:'team/backup.zip',size:nestedBytes.length,etag:'"nested"'}};
  const zipReport=await inspectZip(nested,(start,length)=>Promise.resolve(nestedBytes.subarray(start,start+length)),new AbortController().signal);
  const containerIndex=zipReport.entries.findIndex(row=>row.issue==='unsupported_archive');
  const nestedReport={root:nested.id,index:containerIndex,...await decodeArchive(archive,'folder/backup.tar',1,new AbortController().signal),depth:1};
  const buildMission=(root,format,zipRows)=>({state:{pages:1,zip:{done:zipRows?1:0},formats:{done:1}},
    logicalPage:()=>[root],evidence:(kind,index)=>kind==='zip'?zipRows:format});
  for(const [root,format,zipRows,entryReference,archiveBytes,originalPath] of [
    [direct,directReport,null,[null,0],archive,'backup.tar/folder/file.txt'],
    [nested,nestedReport,zipReport,[containerIndex,0],nestedBytes,'backup.zip/folder/backup.tar/folder/file.txt'],
  ]) {
    const mission=buildMission(root,format,zipRows);
    const bucket={
      async stream(source){assert.equal(source.etag,root.source.etag);return Readable.from([archiveBytes]);},
      async range(source,start,length){assert.equal(source.key,root.source.key);return archiveBytes.subarray(start,start+length);},
    };
    const adapters=createMigrationAdapters({mission,bucket,destination:{},scope:{prefix:'team/'}});
    const item={operation:'extract_archive_member',sourceObjectId:root.id,source:root.source,
      entryReference,originalPath,expandedSize:logical.length};
    assert.deepEqual(await adapters.source.hash(item,new AbortController().signal),{size:logical.length,sha256});
    let extracted=Buffer.alloc(0);
    const result=await adapters.source.transfer(item,new AbortController().signal,async stream=>{
      const chunks=[];for await(const chunk of stream)chunks.push(chunk);extracted=Buffer.concat(chunks);
    });
    assert.deepEqual(extracted,logical);
    assert.deepEqual(result,{size:logical.length,sha256});
  }
});
