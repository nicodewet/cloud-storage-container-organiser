import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { LIMITS, loadConfig, loadModelConfig } from './config.mjs';
import { ReadOnlyBucket, accessPolicy } from './s3.mjs';
import { createAudit } from './audit.mjs';
import { createTools } from './tools.mjs';
import { runAgent } from './agent.mjs';
import { clean } from './analysis.mjs';

// Model prose may echo hostile file names: neutralise terminal escapes, HTML and remote images.
const safeMarkdown = text => text.replaceAll('\t', '    ').split('\n').map(line => clean(line, 10_000)).join('\n').replaceAll('<', '&lt;').replaceAll('![', '!\\[');

async function main() {
  const config = loadConfig();
  if (process.argv.includes('--print-policy')) return console.log(JSON.stringify(accessPolicy(config), null, 2));
  const modelConfig = process.argv.includes('--no-agent') ? null : loadModelConfig(); // fail before touching AWS

  const runId = new Date().toISOString().replace(/[:.]/g, '-');
  const auditPath = resolve('logs', `audit-${runId}.jsonl`);
  const audit = createAudit(auditPath);
  audit('run_started', { bucket: config.bucket, prefix: config.prefix, model: modelConfig?.model ?? null, limits: LIMITS });
  const abort = new AbortController();
  process.once('SIGINT', () => { console.log('\nStopping…'); abort.abort(); });

  const bucket = new ReadOnlyBucket(config, LIMITS, audit);
  try {
    console.log(`Listing s3://${config.bucket}/${config.prefix} (read-only)…`);
    const inventory = await bucket.list(n => console.log(`  ${n} objects`));
    const { tools, facts } = createTools({ inventory, bucket, prefix: config.prefix, limits: LIMITS, audit });

    let narrative = '', incomplete = '';
    if (modelConfig && !abort.signal.aborted) {
      const stateDir = resolve('state', runId); // fresh per run, so agent definitions can change freely
      mkdirSync(stateDir, { recursive: true, mode: 0o700 });
      const result = await runAgent({
        ...modelConfig, tools, stateDir, limits: LIMITS, audit, signal: abort.signal,
        onActivity: name => console.log(`  tool: ${clean(name)}`),
      });
      narrative = result.text;
      // Hitting a limit still reports "completed", so check both.
      if (result.status !== 'completed' || result.limitReached) {
        process.exitCode = 1;
        incomplete = `**Incomplete agent run:** ${result.limitReached?.reason ?? result.status}. The measured facts are unaffected.`;
        const { category, httpStatus, code } = result.providerError ?? {};
        console.error(incomplete, { category, httpStatus, code });
      }
    }

    mkdirSync('reports', { recursive: true, mode: 0o700 });
    const reportPath = join('reports', `assessment-${runId}.md`);
    const report = [
      '# Current-state assessment', `Scope: s3://${config.bucket}/${config.prefix}`,
      ...(incomplete ? [incomplete] : []),
      ...(narrative ? ['## Agent assessment (model-written; check against the measured facts)', safeMarkdown(narrative)] : []),
      '## Measured facts (computed by code)', '```json', JSON.stringify(facts(), null, 2).replaceAll('`', '\\u0060'), '```', '',
    ].join('\n\n');
    writeFileSync(reportPath, report, { mode: 0o600 });
    console.log(narrative ? `\n${safeMarkdown(narrative)}\n` : JSON.stringify(facts(), null, 2));
    console.log(`Report: ${reportPath}\nAudit:  ${auditPath}`);
  } finally {
    bucket.close();
  }
}

main().catch(error => { console.error(`${error.name}: ${clean(error.message, 500)}`); process.exitCode = 1; });
