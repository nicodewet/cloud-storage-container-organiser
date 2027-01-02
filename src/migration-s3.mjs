import { createHash } from 'node:crypto';
import { S3Client, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';
import { fromTemporaryCredentials } from '@aws-sdk/credential-providers';
import { GuardrailError } from './s3.mjs';

const fail = () => { throw new GuardrailError('destination_request_not_allowed'); };

export function destinationExecutionPolicy({ bucket, key }) {
  if (typeof bucket !== 'string' || typeof key !== 'string' || !key || key.length > 1024 ||
      key.startsWith('/') || key.includes('\\') || /[\p{C}]/u.test(key) ||
      /[*?${}]/.test(key) || /%(?:2f|5c|2e)/i.test(key) ||
      key.split('/').some(part => !part || part === '.' || part === '..')) fail();
  return { Version:'2012-10-17', Statement:[{ Effect:'Allow', Action:['s3:GetObject','s3:PutObject'],
    Resource:`arn:aws:s3:::${bucket}/${key}` }] };
}

export function assertDestinationRequest(request, { bucket, region, keys }) {
  if (!['GET','HEAD','PUT'].includes(request.method)) fail();
  const host = request.hostname;
  let key;
  if (host === `${bucket}.s3.${region}.amazonaws.com`) key = request.path.slice(1);
  else if (host === `s3.${region}.amazonaws.com` && request.path.startsWith(`/${bucket}/`))
    key = request.path.slice(bucket.length + 2);
  else fail();
  try { key = decodeURIComponent(key); } catch { fail(); }
  const query = request.query ?? {};
  const queryAllowed = request.method === 'HEAD'
    ? (!Object.keys(query).length || (Object.keys(query).length === 1 && query['x-id'] === 'HeadObject'))
    : (Object.keys(query).length === 1 && query['x-id'] === ({ GET:'GetObject', PUT:'PutObject' })[request.method]);
  if (!keys.has(key) || !queryAllowed) fail();
  if (request.method === 'PUT' && request.headers['if-none-match'] !== '*') fail();
  return key;
}

export function createDestinationBucket({ scope, source, roleArn, transport, maxObjectBytes = 5_000_000_000,
  maxRequests = 500_000, maxReadBytes = 1_000_000_000_000, maxWriteBytes = 1_000_000_000_000,
  stsTransport }) {
  if (!scope?.destination || !source?.accessKeyId || !roleArn ||
      !/^arn:aws:iam::\d{12}:role\/.+/.test(roleArn)) throw new GuardrailError('destination_executor_unavailable');
  let active;
  let activeKey;
  const usage = { requests:0, readBytes:0, writtenBytes:0 };
  const clientFor = key => {
    destinationExecutionPolicy({ bucket:scope.destination, key });
    if (activeKey !== key) {
      active?.destroy();
      const allowed = new Set([key]);
      const assume = fromTemporaryCredentials({ masterCredentials:source,
        clientConfig:{ region:scope.destinationRegion, ...(stsTransport && {
          endpoint:`https://sts.${scope.destinationRegion}.amazonaws.com`, requestHandler:stsTransport }) }, params:{ RoleArn:roleArn,
          RoleSessionName:'storage-migration', DurationSeconds:900,
          Policy:JSON.stringify(destinationExecutionPolicy({ bucket:scope.destination,key })) } });
      active = new S3Client({ region:scope.destinationRegion, credentials:assume, maxAttempts:1 });
      const inner = transport ?? active.config.requestHandler;
      active.config.requestHandler = {
        async handle(request, options) {
          assertDestinationRequest(request, { bucket:scope.destination, region:scope.destinationRegion, keys:allowed });
          if (request.headers['x-amz-expected-bucket-owner'] !== scope.destinationOwner) fail();
          if (++usage.requests > maxRequests) throw new GuardrailError('migration_request_limit');
          if (request.method === 'PUT') {
            if (request.headers['if-none-match'] !== '*') fail();
          }
          return inner.handle(request, options);
        },
        destroy() { inner.destroy?.(); },
      };
      activeKey = key;
    }
    return active;
  };
  return {
    async inspect(key, signal) {
      try {
        const result = await clientFor(key).send(new HeadObjectCommand({ Bucket:scope.destination,
          Key:key, ExpectedBucketOwner:scope.destinationOwner }), { abortSignal:signal });
        return { size:result.ContentLength, modified:result.LastModified?.toISOString() ?? null };
      } catch (error) {
        if (error?.$metadata?.httpStatusCode === 404 || error?.name === 'NotFound' || error?.name === 'NoSuchKey') return null;
        throw error;
      }
    },
    async hash(key, signal) {
      const result = await clientFor(key).send(new GetObjectCommand({ Bucket:scope.destination,
        Key:key, ExpectedBucketOwner:scope.destinationOwner }), { abortSignal:signal });
      const hash = createHash('sha256');
      let size = 0;
      for await (const chunk of result.Body) {
        signal.throwIfAborted(); size += chunk.length;
        if (usage.readBytes + chunk.length > maxReadBytes) { result.Body.destroy?.(); throw new GuardrailError('migration_read_limit'); }
        usage.readBytes += chunk.length;
        hash.update(chunk);
      }
      return { size, sha256:hash.digest('hex') };
    },
    async putIfAbsent(key, body, size, signal, metadata = {}) {
      if (!Number.isSafeInteger(size) || size < 0 || size > maxObjectBytes) throw new GuardrailError('migration_object_size_limit');
      if (usage.writtenBytes + size > maxWriteBytes) throw new GuardrailError('migration_write_limit');
      usage.writtenBytes += size;
      const safeMetadata = {};
      if (typeof metadata.sourceModified === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(metadata.sourceModified))
        safeMetadata['source-modified'] = metadata.sourceModified;
      if (Number.isSafeInteger(metadata.logicalModified) && metadata.logicalModified >= 0)
        safeMetadata['logical-modified'] = String(metadata.logicalModified);
      return clientFor(key).send(new PutObjectCommand({ Bucket:scope.destination, Key:key, Body:body,
        ContentLength:size, ExpectedBucketOwner:scope.destinationOwner, IfNoneMatch:'*',
        ...(Object.keys(safeMetadata).length && { Metadata:safeMetadata }) }), { abortSignal:signal });
    },
    usage,
    close() { active?.destroy(); active = undefined; activeKey = undefined; },
  };
}

export function destinationVerificationPolicy({bucket,key}) {
  destinationExecutionPolicy({bucket,key});
  return {Version:'2012-10-17',Statement:[{Effect:'Allow',Action:'s3:GetObject',
    Resource:`arn:aws:s3:::${bucket}/${key}`}]};
}

export function destinationInventoryPolicy({bucket}) {
  if(typeof bucket!=='string'||!bucket)fail();
  return {Version:'2012-10-17',Statement:[{Effect:'Allow',Action:'s3:ListBucket',
    Resource:`arn:aws:s3:::${bucket}`}]};
}

export function assertDestinationVerificationRequest(request,{bucket,region,owner,key,listing=false}) {
  if(request.method!=='GET'||request.headers['x-amz-expected-bucket-owner']!==owner)fail();
  if(request.hostname!==`${bucket}.s3.${region}.amazonaws.com`)fail();
  const query=request.query??{};
  if(listing) {
    const names=Object.keys(query).sort();
    const allowed=['continuation-token','encoding-type','list-type','max-keys','prefix','x-id'];
    if(request.path!=='/'||!names.every(name=>allowed.includes(name))||query['list-type']!=='2'||
        query.prefix!==''||(query['x-id']&&query['x-id']!=='ListObjectsV2')||!Number.isInteger(Number(query['max-keys']))||
        Number(query['max-keys'])<1||Number(query['max-keys'])>1000||
        (query['encoding-type']&&query['encoding-type']!=='url'))
      fail();
    if(query['continuation-token']&&(typeof query['continuation-token']!=='string'||query['continuation-token'].length>2048))
      fail();
    return null;
  }
  let requested;
  try {requested=decodeURIComponent(request.path.slice(1));}catch{fail();}
  if(!key||requested!==key||Object.keys(query).length!==1||query['x-id']!=='GetObject')fail();
  return requested;
}

export function createDestinationVerifier({scope,source,roleArn,transport,stsTransport,maxRequests=500_000,
  maxObjects=50_000,maxReadBytes=1_000_000_000_000}) {
  if(!scope?.destination||!source?.accessKeyId||!roleArn||!/^arn:aws:iam::\d{12}:role\/.+/.test(roleArn))
    throw new GuardrailError('destination_verifier_unavailable');
  const usage={requests:0,readBytes:0,objects:0};
  let listClient;
  let objectClient,objectKey;
  const requestHandler=(inner,requestKey,listing)=>({
    async handle(request,options) {
      assertDestinationVerificationRequest(request,{bucket:scope.destination,region:scope.destinationRegion,
        owner:scope.destinationOwner,key:requestKey,listing});
      if(++usage.requests>maxRequests)throw new GuardrailError('reconciliation_request_limit');
      return inner.handle(request,options);
    },destroy(){inner.destroy?.();},
  });
  const makeClient=(policy,key,listing)=>{
    const client=new S3Client({region:scope.destinationRegion,credentials:fromTemporaryCredentials({
      masterCredentials:source,clientConfig:{region:scope.destinationRegion,...(stsTransport&&{
        endpoint:`https://sts.${scope.destinationRegion}.amazonaws.com`,requestHandler:stsTransport})},params:{
        RoleArn:roleArn,RoleSessionName:'storage-reconcile',DurationSeconds:900,Policy:JSON.stringify(policy)}}),maxAttempts:1});
    const inner=transport??client.config.requestHandler;
    client.config.requestHandler=requestHandler(inner,key,listing);return client;
  };
  const list=async signal=>{
    if(!listClient)listClient=makeClient(destinationInventoryPolicy({bucket:scope.destination}),null,true);
    const rows=[],tokens=new Set();let token;
    usage.objects=0;
    do {
      signal.throwIfAborted();
      const response=await listClient.send(new ListObjectsV2Command({Bucket:scope.destination,
        ExpectedBucketOwner:scope.destinationOwner,Prefix:'',MaxKeys:1000,...(token&&{ContinuationToken:token})}),
        {abortSignal:signal});
      for(const row of response.Contents??[]) {
        if(typeof row.Key!=='string'||!Number.isSafeInteger(row.Size)||row.Size<0||++usage.objects>maxObjects)
          throw new GuardrailError('reconciliation_object_limit');
        rows.push({key:row.Key,size:row.Size,etag:row.ETag??null});
      }
      token=response.IsTruncated?response.NextContinuationToken:undefined;
      if(response.IsTruncated&&(!token||tokens.has(token)))throw new GuardrailError('reconciliation_listing_invalid');
      if(token)tokens.add(token);
    } while(token);
    return rows;
  };
  const hash=async(key,etag,signal)=>{
    destinationExecutionPolicy({bucket:scope.destination,key});
    if(objectKey!==key) {
      objectClient?.destroy();
      objectClient=makeClient(destinationVerificationPolicy({bucket:scope.destination,key}),key,false);
      objectKey=key;
    }
    const response=await objectClient.send(new GetObjectCommand({Bucket:scope.destination,Key:key,
      ExpectedBucketOwner:scope.destinationOwner,...(etag&&{IfMatch:etag})}),{abortSignal:signal});
    const h=createHash('sha256');let size=0;
    for await(const chunk of response.Body) {
      signal.throwIfAborted();size+=chunk.length;
      if(usage.readBytes+chunk.length>maxReadBytes){response.Body.destroy?.();throw new GuardrailError('reconciliation_read_limit');}
      usage.readBytes+=chunk.length;h.update(chunk);
    }
    return {size,sha256:h.digest('hex')};
  };
  return {list,hash,usage,close(){listClient?.destroy();objectClient?.destroy();listClient=undefined;objectClient=undefined;objectKey=undefined;}};
}
