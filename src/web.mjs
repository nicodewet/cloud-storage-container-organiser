import { validRules, reviewPage } from './classification.mjs';
import { createServer } from 'node:http';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadSharedConfigFiles } from '@smithy/core/config';
import { checkBuckets } from './s3.mjs';
import { nextAction, webScope } from './workflow.mjs';
import { openMission } from './mission.mjs';
import { loadConfig, loadModelConfig, WEB_LIMITS, webPolicy } from './config.mjs';
import { createAudit } from './audit.mjs';
import { boundedBody, checkAccess } from './provider.mjs';
import { investigation } from './investigation.mjs';
import { downloadRates } from './download-approval.mjs';
import { explore, inspectOccurrence } from './explorer.mjs';
import { makePlan, PLAN_PAGE_SIZE, planningPrompt, withPlanningQuestionStatus } from './planning.mjs';
import { generateManifest, manifestPage } from './manifest.mjs';
import { runMigration } from './migration.mjs';
import { runReconciliation } from './reconciliation.mjs';
import { createDestinationBucket, createDestinationVerifier } from './migration-s3.mjs';
import { createMigrationAdapters, cleanupStaleMigrationScratch } from './migration-adapters.mjs';
import { ReadOnlyBucket } from './s3.mjs';

const assets = new Map([['/', 'index.html'], ['/app.js', 'app.js'], ['/style.css', 'style.css']]
  .map(([path, file], i) => [path, { type: ['text/html', 'text/javascript', 'text/css'][i],
    body: readFileSync(new URL('./web/' + file, import.meta.url)) }]));

function countMigrationRows(journal) {
  const counts = { completed:0, excluded:0, accounted:0, failed:0, inProgress:0, pending:0,
    completedBytes:0, plannedBytes:journal.plannedBytes ?? 0 };
  for (const item of Object.values(journal.operations ?? {})) {
    const name = item.status === 'in_progress' ? 'inProgress' : item.status;
    if (name in counts) counts[name]++;
    if (item.status === 'completed') counts.completedBytes += item.size;
  }
  return counts;
}

function countReconciliationRows(journal) {
  const counts = { verified:0, excluded:0, failed:0, pending:0, actualObjects:0, actualBytes:0 };
  for (const item of Object.values(journal.operations ?? {})) {
    if (item.status === 'verified') counts.verified++;
    else if (item.status === 'excluded') counts.excluded++;
    else if (item.status === 'failed') counts.failed++;
    else counts.pending++;
  }
  Object.assign(counts, journal.result?.counts ?? {});
  return counts;
}

export function startupWarning(provider, reason, step = 'scan') {
  const openai = provider.api === 'responses';
  const billing = openai ? 'https://platform.openai.com/settings/organization/billing/overview'
    : 'https://console.anthropic.com/settings/billing';
  const messages = {
    provider_missing: ['AI settings missing.', 'Set MODEL_ID and the selected provider API key, then restart.'],
    provider_credit_balance_exhausted: ['No API credit remaining.', 'Add API credit to the account that owns this key.'],
    provider_quota_exhausted: ['API quota exhausted.', 'Check API credit and spending limits.'],
    provider_billing_limit: ['API spending limit reached.', 'Check the account spending limit.'],
    provider_rate_or_quota_limit: ['API request limited.', 'Wait before retrying. If this persists, check API credit and spending limits.'],
    provider_rate_limit: ['Temporary API rate limit.', 'Wait for the rate limit to reset.'],
    provider_access_denied: ['API access denied.', 'Check the API key and permissions. Restart after changing settings.'],
    provider_model_unavailable: ['Model unavailable.', 'Check MODEL_ID and model access. Restart after changing settings.'],
  };
  const [title, action] = messages[reason] ?? ['Could not confirm API access.', 'Check connectivity, model settings and provider status.'];
  return {
    title: (openai ? 'OpenAI' : 'Anthropic') + ' — ' + title,
    impact: step === 'assess' ? 'AI assessment is required next. Planning and migration are blocked. Your scan is saved. AI conversation is unavailable.' :
      step === 'complete' ? 'Verified complete. No action required. Review is available without credit. AI conversation is unavailable.' :
      step === 'reconcile' ? 'You can continue without credit. Remaining verification is deterministic. AI conversation is unavailable.' :
      step !== 'scan' ? 'Your assessment is saved. Local checks and review can continue without AI. AI conversation is unavailable.' :
      'You can still run npm run scan in another terminal or scan here. It reads S3 metadata without AI. ' +
      'AI conversation and assessment are blocked. You cannot complete the migration because planning requires an AI assessment.',
    action: action + (openai ? ' ChatGPT billing is separate from OpenAI API billing.' : ''),
    billing,
  };
}

export async function startWeb(options) {
  cleanupStaleMigrationScratch();
  const { scope, provider, source, key, audit, limits = WEB_LIMITS } = options;
  const planningRates = downloadRates();
  const code = randomBytes(24).toString('base64url');
  const secrets = new Set([code, key].filter(Boolean));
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
  if (sensitive(location) || (scope.destination && sensitive(scope.destination)) || sensitive(options.model) || !/^[a-z0-9-]+$/.test(scope.region)) throw new Error();
  let mission;
  const step = () => mission ? nextAction(mission.state) : 'scan';
  async function readiness() {
    if (!key || !options.model) {
      const missing = startupWarning(provider, 'provider_missing', step());
      console.warn(missing.title, missing.impact, missing.action);
      return missing;
    }
    console.log('Checking ' + provider.name + ' with the model ID and “Reply OK.” API charges may apply. No storage data is sent.');
    const reason = await checkAccess(options);
    if (!reason) {
      console.log('Model access confirmed. Remaining credit is unknown.');
      return null;
    }
    const warning = startupWarning(provider, reason, step());
    console.warn([warning.title, warning.impact, warning.action, warning.billing,
      step() === 'assess' && !retried ? 'Startup stopped. Restore access and restart npm run web.' : retried ? 'After resolving the issue, restart npm run web.' : 'After resolving the issue, retry in the browser or restart npm run web.'].join('\n'));
    return warning;
  }
  let retried = false;
  let warning;
  try {
    audit('startup_validation', {});
    if (scope.destination) {
      webScope(scope, { S3_DESTINATION_BUCKET: scope.destination, S3_DESTINATION_REGION: scope.destinationRegion,
        S3_SOURCE_OWNER: scope.owner, S3_DESTINATION_OWNER: scope.destinationOwner });
      if (!options.missionRoot || !Object.values(limits).every(n => Number.isFinite(n) && n >= 0)) throw new Error();
      console.log('Checking read access to both buckets. AWS request charges may apply.');
      await checkBuckets({ ...options, limits });
    }
    mission = options.missionRoot && openMission(options.missionRoot, scope, limits, audit);
    audit('mission_evaluated', { step: step() });
    warning = options.checkOnStart ? await readiness() : null;
    if (warning && step() === 'assess') throw new Error('assessment_requires_model');
  } catch (error) { mission?.close(); throw error; }
  let chat, active, running, origin, revision, closing = false, firstPage = 0;
  let migrationJob = null;
  let migrationController = null, migrationPromise = null;
  let reconciliationJob=null,reconciliationController=null,reconciliationPromise=null;
  const createChat = () => investigation({ ...options, mission, firstPage, audit: (event, data) => audit(event, { revision, ...data }), limits, sensitive, protect });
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
      if (req.url === '/pause' || req.url === '/cancel') {
        if (!running || input.revision !== revision || Object.keys(input).length !== 1 ||
            !running.interrupt(req.url === '/pause' ? 'paused' : 'cancelled')) return deny(409);
        return res.writeHead(204).end();
      }
      if (req.url === '/migration-status') {
        if (!mission || input.revision !== revision || Object.keys(input).length !== 1) return deny(409);
        let saved;
        try { saved = mission.currentMigration(); } catch { return deny(409); }
        const record = migrationJob ? { ...migrationJob, counts:migrationJob.counts ?? saved?.journal.counts } :
          (saved ? { status:saved.journal.status === 'running' ? 'interrupted' : saved.journal.status,
          counts:saved.journal.counts ?? null, result:null } : { status:'not_started', counts:null, result:null });
        return res.end(JSON.stringify({ ...record, executorConfigured:Boolean(options.migrationAdapters ||
          options.destinationRoleArn || scope.destinationRoleArn), mission:mission.summary() }));
      }
      if (req.url === '/migration-start') {
        if (!mission || input.revision !== revision || Object.keys(input).length !== 2 ||
            typeof input.digest !== 'string' || !/^[a-f0-9]{64}$/.test(input.digest) ||
            migrationJob?.status === 'running' || reconciliationJob?.status === 'running' || active) return deny(409);
        const approval = mission.currentApproval();
        const plan = mission.planningRecord?.();
        const planDigest = plan && createHash('sha256').update(JSON.stringify(plan)).digest('hex');
        const manifest = planDigest && mission.currentManifest(planDigest);
        if (!approval || !manifest || manifest.digest !== input.digest || mission.recheck || mission.state.stale)
          return deny(409);
        if (!plan.ready || plan.blockers.length || plan.conflicts.length || manifest.totals.unresolved || manifest.blockers?.length)
          return deny(409);
        const controller = new AbortController();
        const scopeRecord = { source:{bucket:scope.bucket,prefix:scope.prefix,owner:scope.owner,region:scope.region},
          destination:{bucket:scope.destination,owner:scope.destinationOwner,region:scope.destinationRegion} };
        const destinationRoleArn = options.destinationRoleArn ?? scope.destinationRoleArn;
        let sourceBucket, destination;
        try {
          if (!options.migrationAdapters) {
            sourceBucket = new ReadOnlyBucket(scope, limits, audit, { masterCredentials:source });
            destination = createDestinationBucket({ scope, source, roleArn:destinationRoleArn,
              transport:options.migrationTransport, stsTransport:options.migrationStsTransport,
              maxObjectBytes:options.maxMigrationObjectBytes });
          }
        } catch (error) {
          sourceBucket?.close(); destination?.close?.();
          audit('migration_start_blocked', { reason:typeof error?.code === 'string' && /^[a-z_]{1,80}$/.test(error.code)
            ? error.code : 'destination_executor_unavailable' });
          return res.writeHead(409, {'content-type':'application/json'}).end(JSON.stringify({status:'blocked',reason:'destination_executor_unavailable'}));
        }
        const adapters = options.migrationAdapters ?? createMigrationAdapters({ mission,bucket:sourceBucket,destination,scope });
        migrationJob = { status:'running', counts:null, result:null };
        const checkpoint = {
          async load() { return mission.currentMigration()?.journal ?? null; },
          async save(journal) { journal.status = 'running'; journal.counts = countMigrationRows(journal); mission.saveMigration(journal); },
        };
        audit('migration_started', { digest:manifest.digest, approvalId:approval.id });
        migrationController = controller;
        migrationPromise = runMigration({ manifestRecord:manifest, approval, scope:scopeRecord, source:adapters.source,
          destination:adapters.destination, checkpoint, signal:controller.signal,
          approvalValid:async current => !mission.recheck && !mission.state.stale &&
            mission.currentApproval()?.id === current.approvalId,
          emit:event => { migrationJob = { ...migrationJob, event, counts:event.counts ?? migrationJob?.counts }; },
          audit:(event,data) => audit(event,data) }).then(result => {
            const status = result.status === 'cancelled' ? (migrationJob?.stopReason ?? 'cancelled') : result.status;
            const saved = mission.currentMigration();
            if (saved) { saved.journal.status = status; saved.journal.counts = result.counts; mission.saveMigration(saved.journal); }
            migrationJob = { status, counts:result.counts, result };
            audit('migration_run_finished', { status, counts:result.counts });
          }).catch(error => {
            migrationJob = { status:'blocked', counts:null, result:{ reason:typeof error?.code === 'string' && /^[a-z_]{1,80}$/.test(error.code)
              ? error.code : 'migration_checkpoint_or_audit_failed' } };
            try { audit('migration_run_failed', { reason:migrationJob.result.reason }); } catch {}
          }).finally(() => { sourceBucket?.close(); destination?.close?.(); adapters.close?.(); migrationController = null; });
        return res.writeHead(202, {'content-type':'application/json'}).end(JSON.stringify({status:'running'}));
      }
      if (req.url === '/migration-cancel' || req.url === '/migration-pause') {
        if (!migrationJob || migrationJob.status !== 'running' || input.revision !== revision ||
            Object.keys(input).length !== 1) return deny(409);
        migrationJob.stopReason = req.url === '/migration-pause' ? 'paused' : 'cancelled';
        migrationController?.abort();
        audit(req.url === '/migration-pause' ? 'migration_paused' : 'migration_cancelled');
        return res.writeHead(204).end();
      }
      if (req.url === '/reconciliation-status') {
        if (!mission || input.revision !== revision || Object.keys(input).length !== 1) return deny(409);
        let saved;
        try { saved = mission.currentReconciliation(); } catch { return deny(409); }
        const record = reconciliationJob ? { ...reconciliationJob, counts:reconciliationJob.counts ?? saved?.journal.counts } :
          (saved ? { status:saved.journal.status === 'running' ? 'interrupted' : saved.journal.status,
            counts:saved.journal.counts ?? null, result:saved.journal.result ?? null } :
            { status:'not_started', counts:null, result:null });
        return res.end(JSON.stringify({ ...record, verifierConfigured:Boolean(options.reconciliationAdapter ||
          options.destinationRoleArn || scope.destinationRoleArn), mission:mission.summary() }));
      }
      if (req.url === '/reconciliation-start') {
        if (!mission || input.revision !== revision || Object.keys(input).length !== 2 ||
            typeof input.digest !== 'string' || !/^[a-f0-9]{64}$/.test(input.digest) ||
            reconciliationJob?.status === 'running' || migrationJob?.status === 'running' || active) return deny(409);
        const approval = mission.currentApproval();
        const plan = mission.planningRecord?.();
        const planDigest = plan && createHash('sha256').update(JSON.stringify(plan)).digest('hex');
        const manifest = planDigest && mission.currentManifest(planDigest);
        const execution = mission.currentMigration();
        if (!approval || !manifest || manifest.digest !== input.digest || mission.recheck || mission.state.stale ||
            execution?.journal?.status !== 'ready_for_verification' || !plan.ready || plan.blockers.length ||
            plan.conflicts.length || manifest.totals.unresolved || manifest.blockers?.length) return deny(409);
        const controller = new AbortController();
        const scopeRecord = { source:{bucket:scope.bucket,prefix:scope.prefix,owner:scope.owner,region:scope.region},
          destination:{bucket:scope.destination,owner:scope.destinationOwner,region:scope.destinationRegion} };
        const destinationRoleArn = options.destinationRoleArn ?? scope.destinationRoleArn;
        let verifier;
        try {
          verifier = options.reconciliationAdapter ?? createDestinationVerifier({ scope, source,
            roleArn:destinationRoleArn, transport:options.verificationTransport,
            stsTransport:options.verificationStsTransport, maxObjects:options.maxReconciliationObjects,
            maxReadBytes:options.maxReconciliationReadBytes });
        } catch (error) {
          audit('reconciliation_start_blocked', { reason:typeof error?.code === 'string' && /^[a-z_]{1,80}$/.test(error.code)
            ? error.code : 'destination_verifier_unavailable' });
          return res.writeHead(409, {'content-type':'application/json'}).end(JSON.stringify({status:'blocked',reason:'destination_verifier_unavailable'}));
        }
        reconciliationJob = { status:'running', counts:null, result:null };
        const checkpoint = {
          async load() { return mission.currentReconciliation()?.journal ?? null; },
          async save(journal) { if (!journal.status) journal.status='running'; journal.counts=countReconciliationRows(journal); mission.saveReconciliation(journal); },
        };
        audit('reconciliation_started', { digest:manifest.digest, approvalId:approval.id });
        reconciliationController = controller;
        reconciliationPromise = runReconciliation({ manifestRecord:manifest, approval, scope:scopeRecord,
          executionJournal:execution.journal, destination:verifier, checkpoint, signal:controller.signal,
          approvalValid:async current => !mission.recheck && !mission.state.stale &&
            mission.currentApproval()?.id === current.approvalId,
          emit:event => { reconciliationJob = { ...reconciliationJob, event, counts:event.counts ?? reconciliationJob?.counts }; },
          audit:(event,data) => audit(event,data) }).then(result => {
            const status = result.status === 'cancelled' ? (reconciliationJob?.stopReason ?? 'cancelled') : result.status;
            const saved = mission.currentReconciliation();
            if (saved) { saved.journal.status=status; saved.journal.counts=result.counts; mission.saveReconciliation(saved.journal); }
            reconciliationJob = { status, counts:result.counts, result:result.result ?? result };
            audit('reconciliation_run_finished', { status, counts:result.counts });
          }).catch(error => {
            reconciliationJob = { status:'blocked', counts:null, result:{ reason:typeof error?.code === 'string' && /^[a-z_]{1,80}$/.test(error.code)
              ? error.code : 'reconciliation_checkpoint_or_audit_failed' } };
            try { audit('reconciliation_run_failed', { reason:reconciliationJob.result.reason }); } catch {}
          }).finally(() => { verifier?.close?.(); reconciliationController=null; });
        return res.writeHead(202, {'content-type':'application/json'}).end(JSON.stringify({status:'running'}));
      }
      if (req.url === '/reconciliation-cancel' || req.url === '/reconciliation-pause') {
        if (!reconciliationJob || reconciliationJob.status !== 'running' || input.revision !== revision ||
            Object.keys(input).length !== 1) return deny(409);
        reconciliationJob.stopReason=req.url==='/reconciliation-pause'?'paused':'cancelled';
        reconciliationController?.abort();
        audit(req.url==='/reconciliation-pause'?'reconciliation_paused':'reconciliation_cancelled');
        return res.writeHead(204).end();
      }
      if (migrationJob?.status === 'running') return deny(409);
      if (req.url === '/download-decision') {
        if (!active || !running || input.revision !== revision || Object.keys(input).length !== 3 ||
            !running.decide(input.id, input.allow)) return deny(409);
        return res.writeHead(204).end();
      }
      if (active) return deny(409);
      if (req.url === '/classification-page') {
        if (!chat || input.revision !== revision || Object.keys(input).length !== 3 ||
            !mission?.state.classification || mission.state.stale) return deny(409);
        const page = reviewPage(mission.classificationRows(), input.category, input.page);
        if (!page) return deny(400);
        return res.end(JSON.stringify(page));
      }
      if (req.url === '/explore') {
        if (!chat || input.revision !== revision || !mission) return deny(409);
        try { return res.end(JSON.stringify(explore(mission, Object.fromEntries(Object.entries(input).filter(([key]) => key !== 'revision'))))); }
        catch { return deny(400); }
      }
      if (req.url === '/explore-detail') {
        if (!chat || input.revision !== revision || Object.keys(input).length !== 2) return deny(400);
        try { return res.end(JSON.stringify(inspectOccurrence(mission, input.id))); }
        catch { return deny(400); }
      }
      if (req.url === '/plan') {
        if (!chat || input.revision !== revision || !mission || Object.keys(input).some(key => !['revision','updates'].includes(key))) return deny(409);
        try { return res.end(JSON.stringify(makePlan(mission, { updates: input.updates ?? [], rates: planningRates }))); }
        catch { return deny(400); }
      }
      if (req.url === '/planning-answer') {
        if (!chat || input.revision !== revision || !mission || Object.keys(input).length !== 3 ||
            typeof input.questionId !== 'string' || typeof input.answer !== 'string' || !input.answer.trim() ||
            input.answer.length > 2000 || /[\p{C}]/u.test(input.answer) || sensitive(input.answer)) return deny(400);
        let plan;
        try { plan = mission.planningRecord?.(); } catch { return deny(409); }
        const suggestions = plan?.suggestion?.pages ? Object.values(plan.suggestion.pages) : plan?.suggestion ? [plan.suggestion] : [];
        const question = suggestions.flatMap(row => row.questions ?? []).find(row => row.id === input.questionId);
        if (!plan?.complete || !question || mission.recheck || mission.state.stale) return deny(409);
        const context = (plan.userContext ?? []).filter(row => row.questionId !== question.id);
        if (context.length >= 20) return deny(409);
        context.push({ source: 'user-provided-planning-context', questionId: question.id,
          question: question.question, why: question.why, answer: input.answer.trim(), at: Date.now() });
        try {
          let suggestion = plan.suggestion;
          if (suggestion?.pages) {
            const pages = { ...suggestion.pages };
            delete pages[question.page ?? 0];
            suggestion = Object.keys(pages).length ? { ...suggestion, pages } : null;
          } else suggestion = null;
          mission.savePlanning(withPlanningQuestionStatus({ ...plan, userContext: context, suggestion }));
          return res.writeHead(204).end();
        } catch { return deny(400); }
      }
      if (req.url === '/plan-suggest') {
        if (!chat || input.revision !== revision || !mission || Object.keys(input).length !== 2 ||
            !Number.isSafeInteger(input.page) || input.page < 0 ||
            mission.recheck || mission.state.stale || !mission.state.assessment) return deny(409);
        let plan;
        try { plan = mission.planningRecord?.(); } catch { return deny(409); }
        if (!plan?.complete) return res.writeHead(409, {'content-type':'application/json'}).end(JSON.stringify({blockers:[{code:'planning_incomplete'}]}));
        if (input.page >= Math.ceil(Object.keys(plan.items).length / PLAN_PAGE_SIZE)) return deny(400);
      }
      if (req.url === '/manifest') {
        if (!chat || input.revision !== revision || !mission || mission.recheck || Object.keys(input).length !== 1) return deny(409);
        const plan = mission.planningRecord?.();
        if (!plan) return res.writeHead(409, {'content-type':'application/json'}).end(JSON.stringify({blockers:[{code:'planning_record_missing'}]}));
        if (!plan.manifestEligible) return res.writeHead(409, {'content-type':'application/json'}).end(JSON.stringify({blockers:plan.blockers}));
        try {
          const candidate = generateManifest(mission,scope,plan);
          const planDigest = createHash('sha256').update(JSON.stringify(plan)).digest('hex');
          let stored = mission.currentManifest(planDigest);
          if (!stored || stored.digest !== candidate.digest) {
            const meta = mission.saveManifest(candidate,planDigest);
            stored = mission.currentManifest(meta.planDigest);
          }
          return res.end(JSON.stringify(manifestPage(stored,0)));
        } catch (error) {
          audit('manifest_generation_blocked', { reason: typeof error?.code === 'string' && /^[a-z_]{1,80}$/.test(error.code) ? error.code : 'manifest_validation_failed' });
          return res.writeHead(409, {'content-type':'application/json'}).end(JSON.stringify({blockers:[{code:typeof error?.code === 'string' && /^[a-z_]{1,80}$/.test(error.code) ? error.code : 'manifest_validation_failed'}]}));
        }
      }
      if (req.url === '/manifest-page') {
        if (!chat || input.revision !== revision || Object.keys(input).length !== 3 || typeof input.digest !== 'string') return deny(400);
        const meta = mission?.state.manifest;
        const plan = mission?.planningRecord?.();
        const currentPlanDigest = plan && createHash('sha256').update(JSON.stringify(plan)).digest('hex');
        if (!meta || mission.recheck || meta.digest !== input.digest || meta.planDigest !== currentPlanDigest) return deny(409);
        try {
          const stored = mission.currentManifest(meta.planDigest);
          if (!stored) return deny(409);
          return res.end(JSON.stringify(manifestPage(stored,input.page)));
        } catch { return deny(409); }
      }
      if (req.url === '/manifest-canonical') {
        if (!chat || input.revision !== revision || Object.keys(input).length !== 2 || typeof input.digest !== 'string') return deny(400);
        const meta = mission?.state.manifest;
        const plan = mission?.planningRecord?.();
        const currentPlanDigest = plan && createHash('sha256').update(JSON.stringify(plan)).digest('hex');
        if (!meta || mission.recheck || meta.digest !== input.digest || meta.planDigest !== currentPlanDigest) return deny(409);
        try {
          const stored = mission.currentManifest(meta.planDigest);
          if (!stored) return deny(409);
          return res.end(JSON.stringify({digest:stored.digest, manifest:JSON.parse(stored.canonical)}));
        } catch { return deny(409); }
      }
      if (req.url === '/approve' || req.url === '/decline') {
        if (!chat || input.revision !== revision || !mission || mission.recheck ||
            Object.keys(input).length !== 2 || typeof input.digest !== 'string' || !/^[a-f0-9]{64}$/.test(input.digest)) return deny(409);
        const plan=mission.planningRecord?.();
        const planDigest=plan && createHash('sha256').update(JSON.stringify(plan)).digest('hex');
        const meta=mission.state.manifest;
        if (!plan || !meta || meta.digest!==input.digest || meta.planDigest!==planDigest) return deny(409);
        try {
          const manifest=mission.currentManifest(planDigest);
          if (!manifest || manifest.digest!==input.digest) return deny(409);
          if (req.url === '/decline') {
            audit('migration_approval_declined',{digest:manifest.digest,version:manifest.version});
            mission.declineApproval();
            return res.end(JSON.stringify({declined:true,mission:mission.summary()}));
          }
          if (!plan.ready || plan.blockers.length || plan.conflicts.length || manifest.totals.unresolved || manifest.blockers?.length)
            return res.writeHead(409,{'content-type':'application/json'}).end(JSON.stringify({blockers:manifest.blockers ?? ['approval_prerequisite_unmet']}));
          const existing=mission.currentApproval();
          if (existing) return res.end(JSON.stringify({approval:existing,mission:mission.summary()}));
          const approval=mission.saveApproval(manifest.digest);
          return res.end(JSON.stringify({approval,mission:mission.summary()}));
        } catch (error) {
          const reason=typeof error?.code==='string' && /^[a-z_]{1,80}$/.test(error.code) ? error.code : 'approval_validation_failed';
          audit('migration_approval_blocked',{reason});
          return res.writeHead(409,{'content-type':'application/json'}).end(JSON.stringify({blockers:[reason]}));
        }
      }
      if (req.url === '/retry' && chat && warning && !retried && revision && input.revision === revision && Object.keys(input).length === 1) {
        retried = true;
        active = readiness();
        try {
          warning = await active;
          if (!warning && scope.destination) {
            await chat.close();
            chat = createChat();
          }
        } finally { active = null; }
        return res.end(JSON.stringify({ warning, retried }));
      }
      if ((req.url === '/new' && !Object.keys(input).length) ||
          (req.url === '/batch' && mission?.state.complete && chat && input.revision === revision &&
            Object.keys(input).length === 2 && Number.isSafeInteger(input.page) && input.page >= 0 && input.page < mission.state.pages)) {
        firstPage = input.page ?? 0;
        audit('new_conversation');
        active = Promise.resolve(chat?.close());
        try { await active; } finally { active = null; }
        for (const secret of secrets) if (!permanent.has(secret)) secrets.delete(secret);
        revision = randomUUID();
        chat = createChat();
        return res.end(JSON.stringify({ scope: location, provider: provider.name, revision, limits, warning, retried, firstPage, mission: mission?.summary() }));
      }
      if (req.url === '/end' && chat && input.revision === revision && Object.keys(input).length === 1) {
        audit('conversation_closed', { revision });
        active = chat.close();
        try { await active; } finally { active = null; }
        chat = null;
        return res.writeHead(204).end();
      }
      let { question } = input;
      const work = mission && ['/scan', '/archives', '/formats', '/verify', '/rescan', '/assess', '/classify', '/recheck', '/plan-suggest'].includes(req.url);
      if (req.url === '/plan-suggest') {
        try { question = planningPrompt(mission.planningRecord(), input.page); } catch { return deny(409); }
      }
      if (req.url === '/recheck' && !mission?.recheck) return deny(409);
      if (req.url === '/classify') {
        if (!scope.destination || !mission?.state.global || mission.state.stale ||
            !['classify','blocked','manifest','manifest_blocked','approval','approved'].includes(step())) return deny(409);
        if (input.rules !== undefined && !validRules(input.rules)) return deny(400);
      }
      if (req.url === '/formats' && (!mission || (step() !== 'formats' &&
          !(['verify', 'classify', 'blocked','manifest','manifest_blocked','approval','approved'].includes(step()) &&
            Object.keys(mission.state.formats?.issues ?? {}).length)))) return deny(409);
      if (req.url === '/archives' && (!mission || step() !== 'archives')) return deny(409);
      if (req.url === '/assess' && (warning || step() !== 'assess')) return deny(409);
      const retryUnknownDuplicates = req.url === '/verify' && mission?.state.global?.unknown &&
        ['classify','blocked','manifest','manifest_blocked'].includes(step());
      if (scope.destination && ((req.url === '/ask' && !mission.state.assessment) ||
          (req.url === '/verify' && step() !== 'verify' && !retryUnknownDuplicates) || (req.url === '/scan' && step() !== 'scan'))) return deny(409);
      if (!chat || input.revision !== revision) return deny(400);
      if (work ? Object.keys(input).length !== (req.url === '/classify' && input.rules !== undefined || req.url === '/plan-suggest' ? 2 : 1) :
          warning || req.url !== '/ask' || Object.keys(input).length !== 2 ||
          typeof question !== 'string' || !question.trim() || question.length > 2000 || /\p{C}/u.test(question) ||
          sensitive(question)) return deny(400);
      const action = req.url.slice(1);
      audit(work ? 'work_started' : 'question_accepted', { revision, action });
      if (work) {
        firstPage = 0;
        active = chat.close();
        try { await active; } finally { active = null; }
        chat = createChat();
      }
      running = chat;
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      const abort = new AbortController();
      res.on('close', () => { if (!res.writableEnded) abort.abort(); });
      active = chat.ask(question, data => {
        if (data.mission && warning && scope.destination) {
          if (data.mission.next === 'assess') warning.impact = 'Your scan is saved. Assessment is required next and requires AI access. Planning and migration are blocked. Restore access, then retry.';
          data.readiness = { warning, retried };
        }
        if (scope.destination && data.reason?.startsWith('provider_')) {
          warning = startupWarning(provider, data.reason, step());
          data.readiness = { warning, retried };
        }
        if (!res.destroyed) res.write(JSON.stringify(data) + '\n');
      }, abort.signal, action, input.rules, input.page);
      try {
        await active;
        if (work) {
          active = running.close();
          await active;
          chat = createChat();
        }
      } finally { running = null; active = null; }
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
    if (migrationJob?.status === 'running') migrationController?.abort();
    if (reconciliationJob?.status === 'running') reconciliationController?.abort();
    server.close();
    server.closeAllConnections();
    await active?.catch(() => {});
    await migrationPromise?.catch(() => {});
    await reconciliationPromise?.catch(() => {});
    await chat?.close();
    mission?.close();
  }
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
  } catch (error) { mission?.close(); throw error; }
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
  let scope, modelConfig, rates, limits;
  // These validators emit fixed messages containing variable names only.
  try {
    scope = webScope(loadConfig());
    modelConfig = loadModelConfig(process.env, { optional: true });
    rates = downloadRates(process.env);
    limits = { ...WEB_LIMITS, ...webPolicy(process.env) };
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
  audit('web_start', { limits });
  const app = await startWeb({ scope, provider, model, rates, limits, missionRoot: 'state/investigations', key: process.env[provider.credentials.apiKeyEnv], source, audit, checkOnStart: true,
    destinationRoleArn:process.env.DESTINATION_EXECUTOR_ROLE_ARN });
  console.log('Open', app.origin, '\nLocal access code (keep private)', app.code);
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => app.shutdown());
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch(error => {
    const message = {
      source_bucket_check_failed: 'Check S3_BUCKET, region, owner and the read role’s scoped ListBucket permission.',
      destination_bucket_check_failed: 'Check S3_DESTINATION_BUCKET, region, owner and the role’s destination ListBucket permission.',
      assessment_requires_model: 'Startup stopped. Restore model access for assessment and restart.',
      invalid_checkpoint: 'Saved evidence is invalid. Restore a valid private state directory before restarting.',
    }[error.message];
    cannotStart(message ?? 'Check local AWS credentials, audit permissions and private state. Close any other instance using this scope.');
  });
