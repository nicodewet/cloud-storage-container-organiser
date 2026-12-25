// The ONLY module that talks to AWS. It exposes two operations: list and hash.
import { createHash } from 'node:crypto';
import { S3Client, ListObjectsV2Command, GetObjectCommand } from '@aws-sdk/client-s3';
import { fromTemporaryCredentials } from '@aws-sdk/credential-providers';

export class GuardrailError extends Error {
  constructor(code) { super(code); this.name = 'GuardrailError'; this.code = code; }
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

export class ReadOnlyBucket {
  #client; #scope; #limits; #audit;
  usage = { s3Requests: 0, downloadedBytes: 0 };

  // `credentials` and `transport` are replaced only by tests.
  constructor(scope, limits, audit, { credentials, transport } = {}) {
    this.#scope = scope; this.#limits = limits; this.#audit = audit;
    // The wrapper below withholds the S3 client's context from the provider. Otherwise it
    // would reuse the guarded S3 handler, which rightly rejects the STS POST.
    const assume = fromTemporaryCredentials({
      clientConfig: { region: scope.region },
      params: {
        RoleArn: scope.roleArn, RoleSessionName: 'storage-assessor',
        DurationSeconds: 3600, Policy: JSON.stringify(accessPolicy(scope)),
      },
    });
    this.#client = new S3Client({
      region: scope.region, maxAttempts: 3, credentials: credentials ?? (() => assume()),
    });
    const inner = transport ?? this.#client.config.requestHandler;
    this.#client.config.requestHandler = {
      handle: (request, options) => {
        const operation = assertAllowedRequest(request, scope);
        if (this.usage.s3Requests >= limits.maxS3Requests) throw new GuardrailError('s3_request_budget_exhausted');
        this.usage.s3Requests++;
        audit('s3_request', { operation, n: this.usage.s3Requests });
        return inner.handle(request, options);
      },
      destroy: () => inner.destroy?.(),
    };
  }

  /** Lists object metadata. Never reads object contents. */
  async list(onPage = () => {}) {
    const objects = [];
    let token, truncated = false;
    do {
      const page = await this.#client.send(new ListObjectsV2Command({
        Bucket: this.#scope.bucket, Prefix: this.#scope.prefix, ContinuationToken: token,
        MaxKeys: Math.min(1000, this.#limits.maxObjects - objects.length),
      }));
      for (const o of page.Contents ?? []) objects.push({
        key: o.Key, size: o.Size ?? 0, etag: o.ETag ?? '',
        modified: o.LastModified?.toISOString() ?? null, storageClass: o.StorageClass ?? 'STANDARD',
      });
      token = page.NextContinuationToken;
      truncated = Boolean(page.IsTruncated);
      onPage(objects.length);
    } while (token && objects.length < this.#limits.maxObjects);
    this.#audit('inventory_finished', { objects: objects.length, truncated });
    return { objects, truncated };
  }

  /** Streams an object through SHA-256. Only the digest leaves this method. */
  async sha256(object, signal) {
    // Reserve the full size up front, so a failed download still uses up budget.
    if (this.usage.downloadedBytes + object.size > this.#limits.maxDownloadBytes) throw new GuardrailError('download_budget_exhausted');
    this.usage.downloadedBytes += object.size;
    const response = await this.#client.send(new GetObjectCommand({
      Bucket: this.#scope.bucket, Key: object.key, IfMatch: object.etag, // fails if changed since listing
    }), { abortSignal: signal });
    const hash = createHash('sha256');
    let received = 0;
    for await (const chunk of response.Body) {
      received += chunk.length;
      if (received > object.size) { response.Body.destroy?.(); throw new GuardrailError('object_larger_than_listed'); }
      hash.update(chunk);
    }
    if (received !== object.size) throw new GuardrailError('incomplete_download');
    return hash.digest('hex');
  }

  close() { this.#client.destroy(); }
}
