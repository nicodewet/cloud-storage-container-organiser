import { createServer } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadSharedConfigFiles } from '@smithy/core/config';
import { loadConfig, loadModelConfig, WEB_LIMITS } from './config.mjs';
import { createAudit } from './audit.mjs';
import { boundedBody } from './provider.mjs';
import { investigation } from './investigation.mjs';

const assets = new Map([['/', 'index.html'], ['/app.js', 'app.js'], ['/style.css', 'style.css']]
  .map(([path, file], i) => [path, { type: ['text/html', 'text/javascript', 'text/css'][i],
    body: readFileSync(new URL('./web/' + file, import.meta.url)) }]));

export async function startWeb(options) {
  const { scope, provider, source, key, audit, limits = WEB_LIMITS } = options;
  const code = randomBytes(24).toString('base64url');
  const secrets = new Set([code, key]);
  function protect(c) {
    for (const value of [c?.accessKeyId, c?.secretAccessKey, c?.sessionToken]) if (value) secrets.add(value);
  }
  protect(source);
  protect(options.credentials);
  for (const [name, value] of Object.entries(process.env))
    if (value && /(?:API_KEY|SECRET|TOKEN|PASSWORD|ACCESS_KEY_ID)$/.test(name)) secrets.add(value);
  const permanent = new Set(secrets);
  const sensitive = value => [...secrets].some(secret => value.includes(secret)) ||
    /(?:AKIA|ASIA)[A-Z0-9]{16}|sk-[\w-]{12,}|-----BEGIN .*PRIVATE KEY|(?:password|secret|api[_-]?key|token)\s*[:=]\s*\S|bearer\s+\S+/i.test(value);
  const location = 's3://' + scope.bucket + '/' + scope.prefix;
  if (sensitive(location) || sensitive(options.model) || !/^[a-z0-9-]+$/.test(scope.region)) throw new Error();
  let chat, active, origin, revision, closing = false;
  const server = createServer({ requestTimeout: 10000, headersTimeout: 5000 }, async (req, res) => {
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    function deny(status) {
      audit('request_denied', { status });
      res.writeHead(status).end();
    }
    try {
      if (closing || req.headers.host !== origin.slice(7)) return deny(403);
      const asset = assets.get(req.url);
      if (asset && req.method === 'GET') return res.writeHead(200, { 'content-type': asset.type + '; charset=utf-8' }).end(asset.body);
      if (req.method !== 'POST' || req.headers.origin !== origin || req.headers.authorization !== 'Bearer ' + code ||
          req.headers['content-type'] !== 'application/json') return deny(403);
      let input;
      try { input = JSON.parse(await boundedBody(req, 8192)); } catch { return deny(400); }
      if (!input || typeof input !== 'object' || Array.isArray(input)) return deny(400);
      if (active) return deny(409);
      if (req.url === '/new' && !Object.keys(input).length) {
        audit('new_conversation');
        active = Promise.resolve(chat?.close());
        try { await active; } finally { active = null; }
        for (const secret of secrets) if (!permanent.has(secret)) secrets.delete(secret);
        revision = randomUUID();
        chat = investigation({ ...options, audit: (event, data) => audit(event, { revision, ...data }), limits, sensitive, protect });
        return res.end(JSON.stringify({ scope: location, provider: provider.name, revision, limits }));
      }
      if (req.url === '/end' && chat && input.revision === revision && Object.keys(input).length === 1) {
        audit('conversation_closed', { revision });
        active = chat.close();
        try { await active; } finally { active = null; }
        chat = null;
        return res.writeHead(204).end();
      }
      const { question } = input;
      if (!chat || req.url !== '/ask' || input.revision !== revision || Object.keys(input).length !== 2 ||
          typeof question !== 'string' || !question.trim() || question.length > 2000 || /\p{C}/u.test(question) ||
          sensitive(question)) return deny(400);
      audit('question_accepted', { revision });
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      const abort = new AbortController();
      res.on('close', () => { if (!res.writableEnded) abort.abort(); });
      active = chat.ask(question, data => {
        if (!res.destroyed) res.write(JSON.stringify(data) + '\n');
      }, abort.signal);
      try { await active; } finally { active = null; }
      res.end();
    } catch {
      closing = true;
      res.destroy();
      await shutdown();
    }
  });
  server.maxConnections = 24;
  async function shutdown() {
    closing = true;
    server.close();
    server.closeAllConnections();
    await active?.catch(() => {});
    await chat?.close();
  }
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = 'http://127.0.0.1:' + server.address().port;
  return { origin, code, shutdown, address: server.address() };
}

export function profileSource(profile, { credentialsFile, configFile }) {
  // Select one complete source. Never combine credentials across files.
  const file = credentialsFile[profile] ?? configFile[profile];
  return { accessKeyId: file?.aws_access_key_id, secretAccessKey: file?.aws_secret_access_key,
    sessionToken: file?.aws_session_token };
}

function cannotStart(message) {
  console.error('Cannot start. ' + message);
  process.exitCode = 1;
}

async function main() {
  process.umask(0o077);
  let scope, modelConfig;
  // These validators emit fixed messages containing variable names only.
  try {
    scope = loadConfig();
    modelConfig = loadModelConfig();
  } catch (error) {
    return cannotStart(error.message);
  }
  const { provider, model } = modelConfig;
  // Resolve locally so credential discovery cannot make unmetered AWS calls.
  const profile = process.env.AWS_PROFILE;
  const source = profile ? profileSource(profile, await loadSharedConfigFiles()) :
    { accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY, sessionToken: process.env.AWS_SESSION_TOKEN };
  if (!source.accessKeyId || !source.secretAccessKey)
    return cannotStart(profile ? 'Check AWS_PROFILE for resolved keys in the AWS credentials or config file.'
      : 'Set AWS_PROFILE or provide AWS credentials in the launching shell.');
  const audit = createAudit('logs/web-' + randomUUID() + '.jsonl');
  audit('web_start', { limits: WEB_LIMITS });
  const app = await startWeb({ scope, provider, model, key: process.env[provider.credentials.apiKeyEnv], source, audit });
  console.log('Open', app.origin, '\nLocal access code (keep private)', app.code);
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => app.shutdown());
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch(() => { console.error('Cannot start. Check scope, local credentials, model and log permissions.'); process.exitCode = 1; });
