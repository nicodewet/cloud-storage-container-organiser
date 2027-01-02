import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { createDestinationBucket, createDestinationVerifier, destinationExecutionPolicy, destinationInventoryPolicy,
  destinationVerificationPolicy, assertDestinationRequest, assertDestinationVerificationRequest } from '../src/migration-s3.mjs';

const base = { bucket:'target-demo', region:'eu-west-1', keys:new Set(['organized/file.txt']) };
const request = (method, path='/organized/file.txt', query={'x-id':method==='PUT'?'PutObject':method==='HEAD'?'HeadObject':'GetObject'}, headers={}) => ({
  method, hostname:'target-demo.s3.eu-west-1.amazonaws.com', path, query, headers,
});

test('destination session policy grants object access to exactly one approved key', () => {
  assert.deepEqual(destinationExecutionPolicy({bucket:base.bucket,key:'organized/file.txt'}), {
    Version:'2012-10-17', Statement:[{Effect:'Allow',Action:['s3:GetObject','s3:PutObject'],
      Resource:'arn:aws:s3:::target-demo/organized/file.txt'}],
  });
  for (const key of ['../outside','/absolute','a\\b','a//b','safe%2f..%2foutside','file*','${aws:username}'])
    assert.throws(()=>destinationExecutionPolicy({bucket:base.bucket,key}),error=>error.code==='destination_request_not_allowed');
});

test('final destination transport admits only exact-key GET, HEAD and conditional create', () => {
  assert.equal(assertDestinationRequest(request('GET'),base),'organized/file.txt');
  assert.equal(assertDestinationRequest(request('HEAD'),base),'organized/file.txt');
  assert.equal(assertDestinationRequest(request('PUT','/organized/file.txt',{'x-id':'PutObject'},{'if-none-match':'*'}),base),'organized/file.txt');
  for (const candidate of [
    request('DELETE'), request('PUT','/organized/file.txt',{'x-id':'PutObject'}),
    request('PUT','/organized/file.txt',{'x-id':'PutObject'},{'if-none-match':'"etag"'}),
    request('GET','/other/file.txt'), request('GET','/organized/file.txt',{'x-id':'GetObject','versionId':'v1'}),
    {...request('GET'),hostname:'attacker.s3.eu-west-1.amazonaws.com'},
  ]) assert.throws(()=>assertDestinationRequest(candidate,base),error=>error.code==='destination_request_not_allowed');
});

test('destination adapter assumes an exact-key session and performs conditional create plus SHA-256 readback', async () => {
  const objects=new Map();
  const policies=[];
  const source={accessKeyId:'TESTACCESSKEY',secretAccessKey:'TESTSECRET'};
  const scope={destination:base.bucket,destinationRegion:base.region,destinationOwner:'123456789012'};
  const stsTransport={async handle(req){
    assert.equal(req.hostname,'sts.eu-west-1.amazonaws.com');
    const body=Buffer.isBuffer(req.body)?req.body.toString():String(req.body);
    const params=new URLSearchParams(body);
    policies.push(JSON.parse(params.get('Policy')));
    const xml='<AssumeRoleResponse><AssumeRoleResult><Credentials><AccessKeyId>TEMPACCESSKEY</AccessKeyId><SecretAccessKey>TEMPSECRET</SecretAccessKey><SessionToken>TEMPTOKEN</SessionToken><Expiration>2099-01-01T00:00:00Z</Expiration></Credentials></AssumeRoleResult></AssumeRoleResponse>';
    return {response:{statusCode:200,headers:{},body:Readable.from([xml])}};
  }};
  const transport={async handle(req){
    const key=assertDestinationRequest(req,{...base,keys:new Set(['organized/file.txt'])});
    assert.equal(req.headers['x-amz-expected-bucket-owner'],'123456789012');
    if(req.method==='HEAD') return {response:{statusCode:objects.has(key)?200:404,
      headers:objects.has(key)?{'content-length':String(objects.get(key).length)}:{},body:Readable.from([])}};
    if(req.method==='GET') return {response:{statusCode:200,headers:{'content-length':String(objects.get(key).length)},body:Readable.from([objects.get(key)])}};
    assert.equal(req.headers['if-none-match'],'*');
    assert.equal(req.headers['x-amz-meta-source-modified'],'2025-01-01T00:00:00.000Z');
    assert.equal(req.headers['x-amz-meta-logical-modified'],'1735689600');
    if(objects.has(key)) return {response:{statusCode:412,headers:{},body:Readable.from([])}};
    // The mock transport stands in for S3, which decodes the SDK's signed
    // streaming body before storing the seven payload bytes.
    for await(const _ of req.body) {}
    objects.set(key,Buffer.from('payload'));
    return {response:{statusCode:200,headers:{},body:Readable.from([])}};
  }};
  const destination=createDestinationBucket({scope,source,roleArn:'arn:aws:iam::123456789012:role/destination',transport,stsTransport});
  const signal=new AbortController().signal;
  assert.equal(await destination.inspect('organized/file.txt',signal),null);
  await destination.putIfAbsent('organized/file.txt',Readable.from([Buffer.from('payload')]),7,signal,
    {sourceModified:'2025-01-01T00:00:00.000Z',logicalModified:1735689600});
  assert.deepEqual(await destination.hash('organized/file.txt',signal),{
    size:7,sha256:'239f59ed55e737c77147cf55ad0c1b030b6d7ee748a7426952f9b852d5a935e5',
  });
  assert.equal(policies.length,1);
  assert.deepEqual(policies[0].Statement[0].Resource,'arn:aws:s3:::target-demo/organized/file.txt');
  assert.equal(destination.usage.writtenBytes,7);
  destination.close();
});

test('destination request, object, read and write budgets fail closed', async () => {
  const objects=new Map();
  const source={accessKeyId:'TESTACCESSKEY',secretAccessKey:'TESTSECRET'};
  const scope={destination:base.bucket,destinationRegion:base.region,destinationOwner:'123456789012'};
  const stsTransport={async handle(){
    const xml='<AssumeRoleResponse><AssumeRoleResult><Credentials><AccessKeyId>TEMPACCESSKEY</AccessKeyId><SecretAccessKey>TEMPSECRET</SecretAccessKey><SessionToken>TEMPTOKEN</SessionToken><Expiration>2099-01-01T00:00:00Z</Expiration></Credentials></AssumeRoleResult></AssumeRoleResponse>';
    return {response:{statusCode:200,headers:{},body:Readable.from([xml])}};
  }};
  const transport={async handle(req){
    const key=assertDestinationRequest(req,{...base,keys:new Set(['organized/file.txt'])});
    assert.equal(req.headers['x-amz-expected-bucket-owner'],'123456789012');
    if(req.method==='HEAD') return {response:{statusCode:200,headers:{'content-length':'4'},body:Readable.from([])}};
    if(req.method==='GET') return {response:{statusCode:200,headers:{'content-length':'4'},body:Readable.from([Buffer.from('data')])}};
    for await(const _ of req.body) {}
    objects.set(key,Buffer.from('data'));
    return {response:{statusCode:200,headers:{},body:Readable.from([])}};
  }};
  const destination=createDestinationBucket({scope,source,roleArn:'arn:aws:iam::123456789012:role/destination',
    transport,stsTransport,maxRequests:1,maxObjectBytes:3,maxReadBytes:3,maxWriteBytes:3});
  const signal=new AbortController().signal;
  await destination.inspect('organized/file.txt',signal);
  await assert.rejects(destination.inspect('organized/file.txt',signal),error=>error.code==='migration_request_limit');
  await assert.rejects(destination.putIfAbsent('organized/file.txt',Readable.from([Buffer.from('data')]),4,signal),
    error=>error.code==='migration_object_size_limit');
  destination.close();

  const readLimited=createDestinationBucket({scope,source,roleArn:'arn:aws:iam::123456789012:role/destination',
    transport,stsTransport,maxReadBytes:3});
  await assert.rejects(readLimited.hash('organized/file.txt',signal),error=>error.code==='migration_read_limit');
  readLimited.close();

  const writeLimited=createDestinationBucket({scope,source,roleArn:'arn:aws:iam::123456789012:role/destination',
    transport,stsTransport,maxWriteBytes:3});
  await assert.rejects(writeLimited.putIfAbsent('organized/file.txt',Readable.from([Buffer.from('data')]),4,signal),
    error=>error.code==='migration_write_limit');
  writeLimited.close();
});

test('concurrent destination creates preserve the first object and reject the racing write', async () => {
  const objects=new Map();
  const source={accessKeyId:'TESTACCESSKEY',secretAccessKey:'TESTSECRET'};
  const scope={destination:base.bucket,destinationRegion:base.region,destinationOwner:'123456789012'};
  const stsTransport={async handle(){
    const xml='<AssumeRoleResponse><AssumeRoleResult><Credentials><AccessKeyId>TEMPACCESSKEY</AccessKeyId><SecretAccessKey>TEMPSECRET</SecretAccessKey><SessionToken>TEMPTOKEN</SessionToken><Expiration>2099-01-01T00:00:00Z</Expiration></Credentials></AssumeRoleResult></AssumeRoleResponse>';
    return {response:{statusCode:200,headers:{},body:Readable.from([xml])}};
  }};
  const transport={async handle(req){
    const key=assertDestinationRequest(req,{...base,keys:new Set(['organized/file.txt'])});
    if(objects.has(key)) return {response:{statusCode:412,headers:{},body:Readable.from([])}};
    objects.set(key,Buffer.from('first'));
    for await(const _ of req.body) {}
    return {response:{statusCode:200,headers:{},body:Readable.from([])}};
  }};
  const destination=createDestinationBucket({scope,source,roleArn:'arn:aws:iam::123456789012:role/destination',transport,stsTransport});
  const results=await Promise.allSettled([
    destination.putIfAbsent('organized/file.txt',Readable.from([Buffer.from('first')]),5,new AbortController().signal),
    destination.putIfAbsent('organized/file.txt',Readable.from([Buffer.from('other')]),5,new AbortController().signal),
  ]);
  assert.equal(results.filter(result=>result.status==='fulfilled').length,1);
  assert.equal(results.filter(result=>result.status==='rejected').length,1);
  assert.deepEqual(objects.get('organized/file.txt'),Buffer.from('first'));
  destination.close();
});

test('verification IAM and transport permit bucket listing plus exact-key conditional reads only', async()=>{
  assert.deepEqual(destinationInventoryPolicy({bucket:base.bucket}).Statement[0],{
    Effect:'Allow',Action:'s3:ListBucket',Resource:'arn:aws:s3:::target-demo'});
  assert.deepEqual(destinationVerificationPolicy({bucket:base.bucket,key:'organized/file.txt'}).Statement[0],{
    Effect:'Allow',Action:'s3:GetObject',Resource:'arn:aws:s3:::target-demo/organized/file.txt'});
  const common={bucket:base.bucket,region:base.region,owner:'123456789012'};
  assert.equal(assertDestinationVerificationRequest({method:'GET',hostname:'target-demo.s3.eu-west-1.amazonaws.com',
    path:'/',query:{'list-type':'2',prefix:'','x-id':'ListObjectsV2','max-keys':'1000'},headers:{
      'x-amz-expected-bucket-owner':'123456789012'}},{...common,listing:true}),null);
  for(const request of [
    {method:'PUT',hostname:'target-demo.s3.eu-west-1.amazonaws.com',path:'/organized/file.txt',query:{'x-id':'PutObject'},headers:{}},
    {method:'GET',hostname:'other.s3.eu-west-1.amazonaws.com',path:'/',query:{'list-type':'2',prefix:'','x-id':'ListObjectsV2','max-keys':'1000'},headers:{}},
    {method:'GET',hostname:'target-demo.s3.eu-west-1.amazonaws.com',path:'/other/file.txt',query:{'x-id':'GetObject'},headers:{'x-amz-expected-bucket-owner':'123456789012'}},
  ]) assert.throws(()=>assertDestinationVerificationRequest(request,{...common,key:'organized/file.txt',listing:request.path==='/'}),
    error=>error.code==='destination_request_not_allowed');
});

test('destination verifier lists and hashes through separate scoped role sessions',async()=>{
  const payload=Buffer.from('verified target');
  const policies=[];
  const source={accessKeyId:'TESTACCESSKEY',secretAccessKey:'TESTSECRET'};
  const scope={destination:base.bucket,destinationRegion:base.region,destinationOwner:'123456789012'};
  const verifierTarget={bucket:scope.destination,region:scope.destinationRegion,owner:scope.destinationOwner};
  const stsTransport={async handle(req){
    const params=new URLSearchParams(Buffer.isBuffer(req.body)?req.body.toString():String(req.body));
    policies.push(JSON.parse(params.get('Policy')));
    const xml='<AssumeRoleResponse><AssumeRoleResult><Credentials><AccessKeyId>TEMPACCESSKEY</AccessKeyId><SecretAccessKey>TEMPSECRET</SecretAccessKey><SessionToken>TEMPTOKEN</SessionToken><Expiration>2099-01-01T00:00:00Z</Expiration></Credentials></AssumeRoleResult></AssumeRoleResponse>';
    return {response:{statusCode:200,headers:{},body:Readable.from([xml])}};
  }};
  const calls=[];
  const transport={async handle(req){
    calls.push(req.method+' '+req.path);
    assert.equal(req.hostname,'target-demo.s3.eu-west-1.amazonaws.com');
    assert.equal(req.headers['x-amz-expected-bucket-owner'],'123456789012');
    if(req.path==='/') {
      assertDestinationVerificationRequest(req,{...verifierTarget,key:null,listing:true});
      if(req.query['continuation-token']) {
        assert.equal(req.query['continuation-token'],'page-two');
        return {response:{statusCode:200,headers:{},body:Readable.from([Buffer.from('<ListBucketResult><Name>target-demo</Name><KeyCount>0</KeyCount><IsTruncated>false</IsTruncated></ListBucketResult>')])}};
      }
      const xml='<ListBucketResult><Name>target-demo</Name><Prefix></Prefix><KeyCount>1</KeyCount><MaxKeys>1000</MaxKeys><IsTruncated>true</IsTruncated><NextContinuationToken>page-two</NextContinuationToken><Contents><Key>organized/file.txt</Key><LastModified>2027-01-01T00:00:00.000Z</LastModified><ETag>&quot;etag&quot;</ETag><Size>15</Size><StorageClass>STANDARD</StorageClass></Contents></ListBucketResult>';
      return {response:{statusCode:200,headers:{},body:Readable.from([xml])}};
    }
    assertDestinationVerificationRequest(req,{...verifierTarget,key:'organized/file.txt'});
    assert.equal(req.headers['if-match'],'"etag"');
    return {response:{statusCode:200,headers:{'content-length':String(payload.length)},body:Readable.from([payload])}};
  }};
  const verifier=createDestinationVerifier({scope,source,roleArn:'arn:aws:iam::123456789012:role/destination',transport,stsTransport});
  const signal=new AbortController().signal;
  assert.deepEqual(await verifier.list(signal),[{key:'organized/file.txt',size:payload.length,etag:'"etag"'}]);
  assert.deepEqual(await verifier.hash('organized/file.txt','"etag"',signal),{
    size:payload.length,sha256:createHash('sha256').update(payload).digest('hex')});
  assert.deepEqual(policies.map(policy=>policy.Statement[0].Action).map(action=>Array.isArray(action)?action:[action]),
    [['s3:ListBucket'],['s3:GetObject']]);
  assert.deepEqual(calls,['GET /','GET /','GET /organized/file.txt']);
  verifier.close();
});

test('destination verifier rejects a repeated continuation token',async()=>{
  const source={accessKeyId:'TESTACCESSKEY',secretAccessKey:'TESTSECRET'};
  const scope={destination:base.bucket,destinationRegion:base.region,destinationOwner:'123456789012'};
  const stsTransport={async handle(){const xml='<AssumeRoleResponse><AssumeRoleResult><Credentials><AccessKeyId>TEMPACCESSKEY</AccessKeyId><SecretAccessKey>TEMPSECRET</SecretAccessKey><SessionToken>TEMPTOKEN</SessionToken><Expiration>2099-01-01T00:00:00Z</Expiration></Credentials></AssumeRoleResult></AssumeRoleResponse>';
    return {response:{statusCode:200,headers:{},body:Readable.from([xml])}};}};
  const transport={async handle(req){
    assert.equal(req.path,'/');
    assertDestinationVerificationRequest(req,{bucket:scope.destination,region:scope.destinationRegion,
      owner:scope.destinationOwner,key:null,listing:true});
    const xml='<ListBucketResult><Name>target-demo</Name><IsTruncated>true</IsTruncated><NextContinuationToken>repeat</NextContinuationToken></ListBucketResult>';
    return {response:{statusCode:200,headers:{},body:Readable.from([xml])}};
  }};
  const verifier=createDestinationVerifier({scope,source,roleArn:'arn:aws:iam::123456789012:role/destination',transport,stsTransport});
  await assert.rejects(verifier.list(new AbortController().signal),error=>error.code==='reconciliation_listing_invalid');
  verifier.close();
});
