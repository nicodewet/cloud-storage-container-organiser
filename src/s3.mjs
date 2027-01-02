// All AWS operations live here, including zero-key startup probes.
import { setTimeout as delay } from 'node:timers/promises';
import { AsyncLocalStorage } from 'node:async_hooks';
import { Transform, pipeline } from 'node:stream';
import { createHash } from 'node:crypto';
import { S3Client, ListObjectsV2Command, GetObjectCommand } from '@aws-sdk/client-s3';
import { fromTemporaryCredentials } from '@aws-sdk/credential-providers';

export class GuardrailError extends Error {
  constructor(code) { super(code); this.name = 'GuardrailError'; this.code = code; }
}

// Explicitly limit recovery to transport errors. Approval, quota, source,
// checkpoint and audit failures must always reach the job controller.
export function transientRead(error) {
  if (error instanceof GuardrailError)
    return ['aws_request_timeout', 'incomplete_download', 'aws_unavailable'].includes(error.code) ? error.code : null;
  if (['TimeoutError', 'RequestTimeout', 'RequestTimeoutException'].includes(error?.name) ||
      error?.code === 'ETIMEDOUT') return 'aws_request_timeout';
  if (['ECONNRESET', 'EPIPE', 'ERR_STREAM_PREMATURE_CLOSE', 'ENETUNREACH', 'EAI_AGAIN'].includes(error?.code))
    return 'connection_interrupted';
  if ([408, 429, 500, 502, 503, 504].includes(error?.$metadata?.httpStatusCode)) return 'aws_unavailable';
  return null;
}

// Layer 1 (AWS): a session policy. AWS grants the INTERSECTION of this and the
// role's own policy, so even an over-privileged role cannot write through this app.
export function accessPolicy({ bucket, prefix }) {
  return {
    Version: '2012-10-17',
    Statement: [
      {
        Effect: 'Allow', Action: 's3:ListBucket', Resource: `arn:aws:s3:::${bucket}`,
        ...(prefix && { Condition: { StringLike: { 's3:prefix': `${prefix}*` } } }),
      },
      { Effect: 'Allow', Action: 's3:GetObject', Resource: `arn:aws:s3:::${bucket}/${prefix}*` },
    ],
  };
}

// Layer 2 (local): the last code to run before bytes leave the machine. It checks the
// actual HTTP request, so it holds whatever command or SDK feature produced it.
export function assertAllowedRequest(request, { bucket, prefix }) {
  const deny = () => { throw new GuardrailError('s3_request_not_allowed'); };
  if (request.method !== 'GET') deny();
  const { hostname, query = {} } = request;
  if (!hostname.endsWith('.amazonaws.com')) deny();
  let key;
  if (hostname.startsWith(`${bucket}.s3.`)) key = request.path.slice(1);
  else if (hostname.startsWith('s3.') && (request.path === `/${bucket}` || request.path.startsWith(`/${bucket}/`))) key = request.path.slice(bucket.length + 2);
  else deny();
  key = decodeURIComponent(key);
  if (key === '') {
    if (query['list-type'] !== '2' || !(query.prefix ?? '').startsWith(prefix)) deny();
    return 'ListObjectsV2';
  }
  // Requiring x-id=GetObject excludes GET sub-resources such as ?acl and ?tagging.
  if (query['x-id'] !== 'GetObject' || Object.keys(query).length !== 1 || !key.startsWith(prefix)) deny();
  return 'GetObject';
}

// Cap AWS response bodies before the SDK buffers XML or delivers a stream.
async function boundedRequest(transport, request, options, maxBytes) {
  const idle = new AbortController();
  const timer = setTimeout(() => idle.abort(), options.timeoutMs);
  const abortSignal = AbortSignal.any([options.abortSignal, idle.signal]);
  let result;
  try {
    result = await transport.handle(request, { ...options, abortSignal });
  } catch (error) {
    clearTimeout(timer);
    if (idle.signal.aborted) throw new GuardrailError('aws_request_timeout');
    throw error;
  }
  const { response } = result;
  const cap = new Transform({
    transform(chunk, encoding, done) {
      timer.refresh();
      maxBytes -= chunk.length;
      if (maxBytes < 0) done(new GuardrailError('aws_response_limit'));
      else done(null, chunk);
    },
  });
  const abort = () => cap.destroy(new GuardrailError(idle.signal.aborted ? 'aws_request_timeout' : 'request_cancelled'));
  abortSignal.addEventListener('abort', abort, { once: true });
  cap.once('close', () => {
    clearTimeout(timer);
    abortSignal.removeEventListener('abort', abort);
  });
  pipeline(response.body, cap, () => {}); // pipeline propagates errors to the SDK reader
  response.body = cap;
  if (abortSignal.aborted) abort();
  return result;
}

export function listedObject(o) {
  return { key: o.Key, size: o.Size ?? 0, etag: o.ETag ?? '',
    modified: o.LastModified?.toISOString() ?? null, storageClass: o.StorageClass ?? 'STANDARD' };
}

export class ReadOnlyBucket {
  #download = new AsyncLocalStorage();
  #attempts = new AsyncLocalStorage();
  #client; #web; #scope; #limits; #audit;
  usage = { s3Requests: 0, downloadedBytes: 0 };

  // `credentials` and `transport` are replaced only by tests.
  constructor(scope, limits, audit, { credentials, masterCredentials, transport, web, probe = false } = {}) {
    this.#web = web; this.#scope = scope; this.#limits = limits; this.#audit = audit;
    const charge = operation => {
      web?.checkTime();
      if (this.usage.s3Requests >= limits.maxS3Requests) throw new GuardrailError('s3_request_budget_exhausted');
      this.usage.s3Requests++;
      audit('s3_request', { operation, n: this.usage.s3Requests });
    };
    if (web && !credentials && !web.source) throw new GuardrailError('source_credentials_required');
    const timed = options => ({ ...options, timeoutMs: limits.requestMs ?? 120000, abortSignal: AbortSignal.any([
      web.signal(),
      ...(options?.abortSignal ? [options.abortSignal] : []),
    ]) });
    const policy = accessPolicy(scope);
    if (probe) policy.Statement = policy.Statement.filter(statement => statement.Action === 's3:ListBucket');
    const assume = fromTemporaryCredentials({
      masterCredentials: web?.source ?? masterCredentials,
      clientConfig: { region: scope.region, ...(web && {
        endpoint: 'https://sts.' + scope.region + '.amazonaws.com',
        requestHandler: {
          async handle(request, options) {
            web.reserve(65536);
            charge('AssumeRole');
            await web.account?.('AssumeRole');
            return boundedRequest(inner, request, timed(options), 65536);
          },
        },
      }) },
      params: {
        RoleArn: scope.roleArn, RoleSessionName: 'storage-assessor',
        DurationSeconds: 3600, Policy: JSON.stringify(policy),
      },
    });
    this.#client = new S3Client({
      region: scope.region, maxAttempts: probe ? 1 : 3, credentials: credentials ?? (async () => {
        const temporary = await assume();
        web?.protect(temporary);
        return temporary;
      }),
      ...(web && { endpoint: 'https://s3.' + scope.region + '.amazonaws.com' }),
    });
    const inner = transport ?? this.#client.config.requestHandler;
    this.#client.config.requestHandler = {
      handle: async (request, options) => {
        const operation = assertAllowedRequest(request, scope);
        const calls = this.#attempts.getStore();
        // Cap SDK and application retries together, before charging or dispatch.
        if (calls && ++calls.used > 3) throw new GuardrailError('aws_unavailable');
        if (probe && (operation !== 'ListObjectsV2' || String(request.query['max-keys']) !== '0' ||
            request.headers['x-amz-expected-bucket-owner'] !== scope.owner)) throw new GuardrailError('invalid_bucket_probe');
        let cap = 4 * 1024 * 1024;
        if (operation === 'GetObject') {
          const object = this.#download.getStore();
          const size = object?.size;
          if (!Number.isSafeInteger(size) || size < 0 || !Number.isSafeInteger(this.usage.downloadedBytes + size + 65536))
            throw new GuardrailError('download_budget_exhausted');
          cap = size + 65536;
          if (web?.reserveDownload) {
            if (this.usage.s3Requests >= limits.maxS3Requests) throw new GuardrailError('s3_request_budget_exhausted');
            await web.reserveDownload(object, cap);
          } else {
            if (this.usage.downloadedBytes + size > limits.maxDownloadBytes) throw new GuardrailError('download_budget_exhausted');
            web?.reserve(cap);
            this.usage.downloadedBytes += size;
          }
        } else web?.reserve(cap);
        charge(operation);
        if (web && operation !== 'GetObject') await web.account?.(operation);
        web?.checkTime();
        return web ? boundedRequest(inner, request, timed(options), cap) : inner.handle(request, options);
      },
      destroy: () => inner.destroy?.(),
    };
  }

  async checkBucket(signal) {
    const result = await this.#client.send(new ListObjectsV2Command({
      Bucket: this.#scope.bucket, Prefix: this.#scope.prefix, MaxKeys: 0, ExpectedBucketOwner: this.#scope.owner,
    }), { abortSignal: signal });
    if (result.Name !== this.#scope.bucket || result.Contents?.length || result.KeyCount !== 0)
      throw new GuardrailError('ambiguous_bucket_identity');
  }

  async #retry(operation, signal, fn) {
    if (!this.#web) return fn();
    const calls = { used: 0 };
    for (let attempt = 1; ; attempt++) {
      signal.throwIfAborted();
      try { return await this.#attempts.run(calls, fn); }
      catch (error) {
        signal.throwIfAborted();
        const reason = transientRead(error);
        // Include retries already made by the AWS SDK in the attempt count.
        const used = Math.max(attempt, calls.used);
        if (!reason || used >= 3) throw error;
        this.#audit('aws_read_retry', { operation, reason, attempt: used + 1 });
        this.#web.retry?.({ operation, reason, attempt: used + 1 });
        await delay(250 * 2 ** (used - 1), undefined, { signal });
      }
    }
  }

  async page(token, signal) {
    return this.#retry('ListObjectsV2', signal, () => this.#page(token, signal));
  }
  async #page(token, signal) {
    return this.#client.send(new ListObjectsV2Command({
      Bucket: this.#scope.bucket, ExpectedBucketOwner: this.#scope.owner, Prefix: this.#scope.prefix, ContinuationToken: token, MaxKeys: 1000,
    }), { abortSignal: signal });
  }

  /** Lists object metadata. Never reads object contents. */
  async list(onPage = () => {}, signal, accept = () => true) {
    const objects = [];
    let token, truncated = false;
    do {
      let page;
      try {
        page = await this.#client.send(new ListObjectsV2Command({
          Bucket: this.#scope.bucket, Prefix: this.#scope.prefix, ContinuationToken: token,
          MaxKeys: Math.min(1000, this.#limits.maxObjects - objects.length),
        }), { abortSignal: signal });
      } catch (error) {
        if (!objects.length || !signal) throw error;
        return { objects, truncated: true, reason: 'listing_failed' };
      }
      for (const o of page.Contents ?? []) {
        if (objects.length >= this.#limits.maxObjects || !o.Key?.startsWith(this.#scope.prefix) || !accept(o))
          return { objects, truncated: true, reason: 'inventory_limit_or_unsafe_metadata' };
        objects.push(listedObject(o));
      }
      token = page.NextContinuationToken;
      truncated = Boolean(page.IsTruncated);
      onPage(objects.length);
    } while (token && objects.length < this.#limits.maxObjects);
    this.#audit('inventory_finished', { objects: objects.length, truncated });
    return { objects, truncated };
  }

  async range(object, start, length, signal) {
    return this.#retry('GetObject', signal, () => this.#range(object, start, length, signal));
  }
  async #range(object, start, length, signal) {
    if (!object.etag || !Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(length) ||
        length < 1 || length > 32 * 1024 * 1024 || start > object.size - length)
      throw new GuardrailError('invalid_archive_range');
    signal.throwIfAborted();
    const end = start + length - 1;
    const result = await this.#download.run({ ...object, size: length }, () => this.#client.send(new GetObjectCommand({
      Bucket: this.#scope.bucket, Key: object.key, ExpectedBucketOwner: this.#scope.owner,
      IfMatch: object.etag, Range: 'bytes=' + start + '-' + end,
    }), { abortSignal: signal }));
    if (result.$metadata.httpStatusCode !== 206 || result.ETag !== object.etag ||
        result.ContentRange !== 'bytes ' + start + '-' + end + '/' + object.size ||
        result.ContentLength !== length) {
      result.Body?.destroy?.();
      throw new GuardrailError('archive_range_mismatch');
    }
    const data = Buffer.alloc(length);
    let offset = 0;
    for await (const chunk of result.Body) {
      if (offset + chunk.length > length) throw new GuardrailError('archive_range_mismatch');
      offset += chunk.copy(data, offset);
    }
    if (offset !== length) throw new GuardrailError('incomplete_download');
    return data;
  }

  /** Streams an object through SHA-256. Only the digest leaves this method. */
  async sha256(object, signal, onBytes) {
    return this.#retry('GetObject', signal, () => this.#sha256(object, signal, onBytes));
  }

  /** Opens one source object with its saved ETag condition and metered read budget. */
  async stream(object, signal) {
    if (!object?.etag || !Number.isSafeInteger(object.size) || object.size < 0 ||
        typeof object.key !== 'string' || !object.key.startsWith(this.#scope.prefix))
      throw new GuardrailError('source_identity_unavailable');
    return this.#retry('GetObject', signal, async () => {
      signal.throwIfAborted();
      if ((!this.#web?.reserveDownload || this.usage.s3Requests >= this.#limits.maxS3Requests) &&
          this.usage.downloadedBytes + object.size > this.#limits.maxDownloadBytes)
        throw new GuardrailError('download_budget_exhausted');
      const response = await this.#download.run(object, () => this.#client.send(new GetObjectCommand({
        Bucket: this.#scope.bucket, Key: object.key, ExpectedBucketOwner: this.#scope.owner, IfMatch: object.etag,
      }), { abortSignal: signal }));
      if (response.ETag !== object.etag || response.ContentLength !== object.size || !response.Body) {
        response.Body?.destroy?.();
        throw new GuardrailError('source_identity_changed');
      }
      return response.Body;
    });
  }
  async #sha256(object, signal, onBytes) {
    // Reserve the full size up front, so a failed download still uses up budget.
    if ((!this.#web?.reserveDownload || this.usage.s3Requests >= this.#limits.maxS3Requests) &&
        this.usage.downloadedBytes + object.size > this.#limits.maxDownloadBytes) throw new GuardrailError('download_budget_exhausted');
    const response = await this.#download.run(object, () => this.#client.send(new GetObjectCommand({
      Bucket: this.#scope.bucket, Key: object.key, ExpectedBucketOwner: this.#scope.owner, IfMatch: object.etag, // fails if changed since listing
    }), { abortSignal: signal }));
    const hash = createHash('sha256');
    let received = 0;
    for await (const chunk of response.Body) {
      received += chunk.length;
      if (received > object.size) { response.Body.destroy?.(); throw new GuardrailError('object_larger_than_listed'); }
      hash.update(chunk);
      if (received < object.size) onBytes?.(received);
    }
    if (received !== object.size) throw new GuardrailError('incomplete_download');
    return hash.digest('hex');
  }

  close() { this.#client.destroy(); }
}

// Separate short-lived list-only sessions. The destination is never an agent tool.
export async function checkBuckets({ scope, source, limits, audit, transport }) {
  for (const [label, target] of [['source', scope], ['destination', {
    bucket: scope.destination, region: scope.destinationRegion, owner: scope.destinationOwner,
    prefix: '', roleArn: scope.roleArn,
  }]]) {
    const signal = AbortSignal.timeout(Math.min(15000, limits.requestMs));
    let bucket, reserved = 0;
    try {
      audit('bucket_check', { label, listUsd: limits.listRate / 1000 });
      bucket = new ReadOnlyBucket(target, { ...limits, maxS3Requests: Math.min(4, limits.maxS3Requests) },
        (event, data) => audit(event, { ...data, label }), { transport, probe: true, web: {
          source, signal: () => signal, protect() {}, checkTime: () => signal.throwIfAborted(),
          reserve(n) { if ((reserved += n) > limits.transferBytes) throw new GuardrailError('transfer_limit'); },
        } });
      await bucket.checkBucket(signal);
      audit('bucket_confirmed', { label });
    } catch {
      throw new GuardrailError(label + '_bucket_check_failed');
    } finally { bucket?.close(); }
  }
}
