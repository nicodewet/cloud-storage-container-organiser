import { pathToFileURL } from 'node:url';
// Manual, separately authorised provider check. No AWS client request can
// leave this process. The local transport serves only a synthetic listing.
import { Readable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { createAudit } from '../src/audit.mjs';
import { loadModelConfig, WEB_LIMITS } from '../src/config.mjs';
import { startWeb } from '../src/web.mjs';

const listing = '<ListBucketResult><IsTruncated>false</IsTruncated>' +
  [['a.zip', 1500000], ['b.ZIP', 750000], ['c.txt', 750000]].map(([name, size]) =>
    '<Contents><Key>demo/' + name + '</Key><Size>' + size + '</Size></Contents>').join('') +
  '</ListBucketResult>';

export async function syntheticWeb({ provider, model, key, audit }) {
  return startWeb({
    provider, model, key, audit,
    scope: { region: 'eu-west-1', bucket: 'synthetic-only', prefix: 'demo/', roleArn: 'arn:aws:iam::123456789012:role/test' },
    credentials: { accessKeyId: 'TESTACCESSKEY', secretAccessKey: 'TESTSECRETKEY' },
    transport: { async handle(request) {
      if (request.method !== 'GET' || request.path !== '/' || request.query['list-type'] !== '2')
        throw new Error('Only synthetic listings are supported');
      return { response: { statusCode: 200, headers: {}, body: Readable.from([Buffer.from(listing)]) } };
    } },
  });
}

async function main() {
  process.umask(0o077);
  const { provider, model } = loadModelConfig();
  if (provider.api !== 'responses') throw new Error('Requires OpenAI');
  const audit = createAudit('logs/web-' + randomUUID() + '.jsonl');
  audit('synthetic_web_start', { limits: WEB_LIMITS });
  const app = await syntheticWeb({ provider, model, key: process.env.OPENAI_API_KEY, audit });
  console.log('Synthetic storage only. Questions and test metadata go to OpenAI. API charges apply.');
  console.log('Open', app.origin, '\nLocal access code (keep private)', app.code);
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => app.shutdown());
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href && process.argv[2] === '--live-openai')
  main().catch(() => { console.error('Check OpenAI model settings and log permissions.'); process.exitCode = 1; });
