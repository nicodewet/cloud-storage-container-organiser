// Durable investigation evidence, separate from temporary agent/chat state.
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { nextAction, workflowSummary } from './workflow.mjs';
import { hint, inventoryTotals, rootRecord } from './inventory.mjs';
import { GuardrailError } from './s3.mjs';

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const stable=value=>Array.isArray(value)?value.map(stable):value&&typeof value==='object'
  ?Object.fromEntries(Object.keys(value).sort().map(key=>[key,stable(value[key])])):value;
const same=(a,b)=>JSON.stringify(stable(a))===JSON.stringify(stable(b));
const invalid = () => { throw new GuardrailError('invalid_checkpoint'); };
const integer = n => Number.isSafeInteger(n) && n >= 0;

export function openMission(root, scope, limits, audit = () => {}) {
  const id = digest([scope.bucket, scope.prefix, scope.region, scope.roleArn, scope.owner, scope.destination, scope.destinationRegion, scope.destinationOwner]);
  const dir = join(root, id);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const check = (file, directory = false) => {
    const info = lstatSync(file);
    if ((directory ? !info.isDirectory() : !info.isFile()) || (info.mode & 0o077) ||
        info.uid !== process.getuid?.() || info.size > 8388608) invalid();
  };
  check(dir, true);
  const lock = join(dir, 'owner');
  if (existsSync(lock)) {
    check(lock);
    const pid = Number(readFileSync(lock, 'utf8'));
    if (!integer(pid) || !pid) invalid();
    try { process.kill(pid, 0); } catch (error) {
      if (error.code === 'ESRCH') unlinkSync(lock);
      else throw error;
    }
  }
  writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 });
  let closed = false;
  const close = () => {
    if (!closed && existsSync(lock)) unlinkSync(lock);
    closed = true;
  };
  function write(name, data) {
    const tmp = join(dir, randomUUID());
    const body = JSON.stringify({ data, checksum: digest([id, name, data]) });
    if (Buffer.byteLength(body) > 8388608) invalid();
    writeFileSync(tmp, body, { mode: 0o600, flag: 'wx', flush: true });
    renameSync(tmp, join(dir, name));
  }
  function read(name) {
    const path = join(dir, name);
    check(path);
    const { data, checksum } = JSON.parse(readFileSync(path, 'utf8'));
    if (digest([id, name, data]) !== checksum) invalid();
    return data;
  }
  const blank = () => ({ pages: 0, offset: 0, count: 0, bytes: 0, disk: 0, complete: false,
    fingerprint: digest(id), archives: 0, empty: 0, verified: 0, nextGroup: 0, skipped: 0, started: Date.now() });
  let totals = inventoryTotals();
  function validatePage(page) {
    if (!Array.isArray(page) || page.length > 1000 || page.some(o =>
      typeof o?.key !== 'string' || !o.key.startsWith(scope.prefix ?? '') || !integer(o.size))) invalid();
  }
  function include(page) {
    totals.add(page);
    Object.assign(state, totals.summary());
  }
  let state;
  let failed = false;
  function save() {
    if (failed) throw new GuardrailError('checkpoint_write_failed');
    try { write('progress', state); }
    catch {
      failed = true;
      throw new GuardrailError('checkpoint_write_failed');
    }
  }
  try {
    if (!existsSync(join(dir, 'progress'))) {
      if (readdirSync(dir).some(name => name !== 'owner')) invalid();
      state = { ...blank(), spend: { aws: 0, model: 0, attempts: 0, calls: 0, downloads: 0 } };
      save();
    } else state = read('progress');
    if (![state.pages, state.offset, state.count, state.bytes, state.disk, state.nextGroup, state.verified,
      state.skipped, state.started, state.spend.aws, state.spend.model, state.spend.calls, state.spend.attempts, state.spend.downloads].every(integer) ||
      state.offset > state.pages || typeof state.complete !== 'boolean' || state.disk > limits.inventoryDiskBytes) invalid();
    if (state.complete && !state.pages) invalid();
    let fingerprint = digest(id), count = 0, bytes = 0, checkedZips = 0;
    const rebuilt = zipTotals();
    for (let i = 0; i < state.pages; i++) {
      const page = read('page-' + i);
      validatePage(page);
      include(page);
      fingerprint = digest([fingerprint, page]);
      count += page.length;
      for (const object of page) {
        bytes += object.size;
        if (checkedZips >= (state.zip?.done ?? 0) || hint(object) !== 'zip') continue;
        const report = read('zip-' + checkedZips++);
        if (report.root !== rootRecord(scope, object).id) invalid();
        addZip(rebuilt, report.summary);
      }
    }
    for (let i = 0; i < (state.formats?.done ?? 0); i++) read(formatName(i));
    if (state.global && !state.stale) {
      const result = read('matches');
      if (digest(result.summary) !== digest(state.global) || result.basis !== fingerprint) invalid();
    }
    if (state.classification && !state.stale) classificationRows();
    if (state.zip && digest(rebuilt) !== digest(state.zip)) invalid();
    if (state.count !== count || bytes !== state.bytes || state.fingerprint !== fingerprint ||
        (state.assessment && (!state.complete || state.assessment.basis !== fingerprint))) invalid();
  } catch (error) { close(); throw error; }

  let recheck = Boolean(scope.destination && state.pages);
  function summary() {
    if (failed) return undefined;
    if (!recheck && state.planning) planningRecord();
    const { token, fingerprint, assessment, formatVersions, classificationSlot, ...safe } = state;
    if (state.approval?.status === 'approved') {
      if (recheck) safe.approval = { ...state.approval, status: 'requires_recheck' };
      else { currentApproval(); safe.approval = state.approval; }
    }
    if (state.migration && !recheck) safe.migration = currentMigration()?.journal?.summary ?? state.migration;
    if (state.reconciliation && !recheck) safe.reconciliation = currentReconciliation()?.journal?.result ?? state.reconciliation;
    if (state.stale) {
      delete safe.zip;
      delete safe.formats;
      delete safe.global;
      delete safe.classification;
      delete safe.comparison;
    }
    if (safe.global) {
      const { examples, treeExamples } = read('matches');
      safe.matches = { examples, treeExamples };
    }
    const manifest=state.manifest&&!recheck?currentManifest(planningRecord()&&digest(planningRecord())):null;
    const approval=state.approval&&!recheck?currentApproval():null;
    const reconciliation=state.reconciliation&&!recheck?currentReconciliation()?.journal?.result:null;
    const downstream=manifest&&approval?{
      scope:manifest.scope,destination:scope.destination,
      manifest:{digest:manifest.digest,scope:manifest.scope,destination:scope.destination,sourceCurrent:!state.stale,
        accounted:true,unresolved:manifest.totals.unresolved??0,
        unresolvedArchives:(manifest.gaps??[]).filter(row=>row.stage==='zip'||row.stage==='formats').reduce((sum,row)=>sum+row.count,0),
        conflicts:planningRecord()?.conflicts?.length??0},
      approval:{digest:manifest.digest,scope:manifest.scope,destination:scope.destination,explicit:true,current:true},
      reconciliation:reconciliation?{...reconciliation,current:reconciliation.status==='verified'&&
        same(reconciliation.scope,manifest.scope)&&reconciliation.digest===manifest.digest}:null,
    }:undefined;
    return { ...safe, recheck, destination: scope.destination,
      ...workflowSummary({ ...state, approval:safe.approval, migration:safe.migration }, downstream),
      assessment: assessment?.text };
  }
  function append(objects, token, complete) {
    if (!complete && (typeof token !== 'string' || !token || token === state.token || token.length > 16384)) invalid();
    if (objects.length > 1000 || (!complete && !objects.length)) invalid();
    const disk = state.disk + Buffer.byteLength(JSON.stringify(objects)) + 256;
    const bytes = state.bytes + objects.reduce((n, o) => n + o.size, 0);
    if (disk > limits.inventoryDiskBytes || !integer(bytes)) throw new GuardrailError('inventory_disk_or_size_limit');
    if (failed) throw new GuardrailError('checkpoint_write_failed');
    validatePage(objects);
    write('page-' + state.pages, objects);
    include(objects);
    state.fingerprint = digest([state.fingerprint, objects]);
    Object.assign(state, { pages: state.pages + 1, count: state.count + objects.length, bytes, disk, complete, token });
    save();
  }
  function logicalPage(index) {
    if (failed || recheck || state.stale || !integer(index) || index >= state.pages) invalid();
    return read('page-' + index).map(object => rootRecord(scope, object));
  }
  function window(accept, forChat, first = 0) {
    if (failed) throw new GuardrailError('checkpoint_write_failed');
    const objects = [];
    const start = forChat ? first : state.offset;
    let end = start;
    while (end < state.pages) {
      const page = read('page-' + end);
      if (objects.length + page.length > limits.maxObjects || !page.every(accept)) {
        if (!objects.length) throw new GuardrailError('inventory_limit_or_unsafe_metadata');
        break;
      }
      objects.push(...page);
      end++;
    }
    return { objects, end, truncated: !state.complete || start > 0 || end < state.pages };
  }
  function zipTotals() {
    return { done: 0, files: 0, folders: 0, bytes: 0, nested: 0, incomplete: 0, types: {}, issues: {} };
  }
  function addZip(totals, summary) {
    totals.done++;
    if (Object.keys(summary.issues).length) totals.incomplete++;
    for (const key of ['files', 'folders', 'bytes', 'nested']) {
      totals[key] += summary[key];
      if (!integer(totals[key])) invalid();
    }
    for (const group of ['types', 'issues'])
      for (const [key, n] of Object.entries(summary[group])) totals[group][key] = (totals[group][key] ?? 0) + n;
  }
  function recordZip(report) {
    if (failed || recheck || state.stale || !state.complete) invalid();
    const totals = structuredClone(state.zip ?? zipTotals());
    if (totals.done >= (state.types?.zip?.count ?? 0)) invalid();
    const disk = state.disk + Buffer.byteLength(JSON.stringify(report)) + 256;
    if (disk > limits.inventoryDiskBytes) throw new GuardrailError('inventory_disk_or_size_limit');
    const name = 'zip-' + totals.done;
    addZip(totals, report.summary);
    write(name, report);
    state.disk = disk;
    state.zip = totals;
    if (state.planning) invalidatePlanning('archive_evidence_changed');
    save();
  }
  function evidence(kind, index) {
    if (failed || state.stale || recheck || !integer(index) || !['zip', 'formats'].includes(kind) ||
        index >= (state[kind]?.done ?? 0)) invalid();
    return read(kind === 'formats' ? formatName(index) : kind + '-' + index);
  }
  function storeEvidence(name, data) {
    if (failed || state.stale || recheck || !state.complete) invalid();
    const disk = state.disk + Buffer.byteLength(JSON.stringify(data)) + 256;
    if (disk > limits.inventoryDiskBytes) throw new GuardrailError('inventory_disk_or_size_limit');
    write(name, data);
    state.disk = disk;
  }
  function formatName(index) {
    return 'formats-' + index + (state.formatVersions?.[index] ? '-new' : '');
  }
  function classificationRows() {
    if (!state.global || state.stale || state.classification?.version !== 1) invalid();
    const report = read('classification-' + state.classificationSlot);
    if (report.basis !== digest([state.fingerprint, state.global]) ||
        digest(report.summary) !== digest(state.classification)) invalid();
    return report.rows;
  }
  function globalReport() {
    if (!state.global || state.stale) invalid();
    const report = read('matches');
    if (report.basis !== state.fingerprint || digest(report.summary) !== digest(state.global)) invalid();
    return report;
  }
  function planningRecord() {
    if (!state.planning) return null;
    let record;
    try { record = read('planning'); }
    catch { invalidatePlanning('planning_evidence_corrupt'); return null; }
    if (digest(record.plan) !== digest(state.planning)) {
      invalidatePlanning('planning_checkpoint_changed');
      return null;
    }
    if (record.basis !== digest([state.fingerprint, state.global, state.classification, state.formats, state.zip])) {
      invalidatePlanning('plan_evidence_changed');
      return null;
    }
    return record.plan;
  }
  function invalidatePlanning(reason) {
    invalidateApproval(reason);
    const names = ['planning'];
    if (state.manifest?.version) names.push('manifest-' + state.manifest.version);
    for (const name of names) {
      const path = join(dir, name);
      if (!existsSync(path)) continue;
      try { state.disk = Math.max(0, state.disk - Buffer.byteLength(JSON.stringify(read(name))) - 256); }
      catch { state.disk = Math.max(0, state.disk - lstatSync(path).size); }
      unlinkSync(path);
    }
    delete state.planning;
    delete state.manifest;
    clearReconciliation();
    save();
  }
  function savePlanning(plan) {
    if (failed || state.stale || !state.complete) invalid();
    const basis = digest([state.fingerprint, state.global, state.classification, state.formats, state.zip]);
    const record = { basis, plan };
    if (state.approval?.status === 'approved' && state.approval.planDigest !== digest(plan)) invalidateApproval('plan_changed');
    if (state.planning) state.disk -= Buffer.byteLength(JSON.stringify(read('planning'))) + 256;
    storeEvidence('planning', record);
    state.planning = plan;
    save();
  }
  function currentManifest(planDigest) {
    const meta = state.manifest;
    if (!meta || meta.planDigest !== planDigest) return null;
    const manifest = read('manifest-' + meta.version);
    if (manifest.digest !== meta.digest || createHash('sha256').update(manifest.canonical).digest('hex') !== meta.digest) invalid();
    return manifest;
  }
  function saveManifest(manifest, planDigest) {
    if (failed || state.stale || !state.complete || !manifest || typeof manifest.digest !== 'string') invalid();
    if (state.manifest?.digest === manifest.digest && state.manifest.planDigest === planDigest) return state.manifest;
    invalidateApproval('manifest_changed');
    const version = (state.manifest?.version ?? 0) + 1;
    const data = { ...manifest, version };
    storeEvidence('manifest-' + version, data);
    state.manifest = { digest:manifest.digest,version,planDigest,unresolved:manifest.totals?.unresolved ?? 0,
      blockers:manifest.blockers ?? [] };
    save();
    return state.manifest;
  }
  const approvalScope = () => ({ source:{bucket:scope.bucket,prefix:scope.prefix,owner:scope.owner,region:scope.region},
    destination:{bucket:scope.destination,owner:scope.destinationOwner,region:scope.destinationRegion} });
  const scopeMatches = value => value?.source?.bucket===scope.bucket && value.source.prefix===scope.prefix &&
    value.source.owner===scope.owner && value.source.region===scope.region && value.destination?.bucket===scope.destination &&
    value.destination.owner===scope.destinationOwner && value.destination.region===scope.destinationRegion;
  function invalidateApproval(reason) {
    if (state.approval?.status !== 'approved') return null;
    state.approval = { ...state.approval, status:'invalidated', reason, invalidatedAt:Date.now() };
    clearReconciliation();
    save();
    audit('migration_approval_invalidated',{id:state.approval.id,digest:state.approval.manifestDigest,reason});
    return state.approval;
  }
  function currentApproval() {
    const meta=state.approval;
    if (meta?.status !== 'approved' || recheck) return null;
    if (typeof meta.id!=='string' || !/^[a-f0-9-]{36}$/.test(meta.id)) invalid();
    let record,plan,planDigest,manifest;
    try {
      record=read('approval-' + meta.id);
      plan=planningRecord();
      planDigest=plan && digest(plan);
      manifest=planDigest && currentManifest(planDigest);
    } catch (error) {
      if (error?.code==='checkpoint_write_failed') throw error;
      invalidateApproval('approval_evidence_corrupt');
      return null;
    }
    if (!plan?.ready || plan.blockers.length || plan.conflicts.length || !manifest || manifest.digest!==meta.manifestDigest ||
        planDigest!==meta.planDigest || !scopeMatches(record.scope) || record.id!==meta.id ||
        record.status!=='approved' || record.manifestDigest!==manifest.digest || record.planDigest!==planDigest ||
        record.manifestVersion!==manifest.version || record.manifestVersion!==meta.manifestVersion ||
        record.schemaVersion!==manifest.schemaVersion || record.schemaVersion!==meta.schemaVersion ||
        record.approvedAt!==meta.approvedAt ||
        manifest.totals.unresolved || manifest.blockers?.length) {
      invalidateApproval('approval_binding_changed');
      return null;
    }
    return record;
  }
  function currentMigration() {
    const meta = state.migration;
    if (!meta) return null;
    const record = read('migration-current');
    if (!record || !integer(record.version) || record.version < meta.version ||
        typeof record.digest !== 'string' || digest(record.journal) !== record.digest ||
        (record.version === meta.version && record.digest !== meta.digest) ||
        record.journal?.binding?.digest !== state.manifest?.digest ||
        record.journal?.binding?.approvalId !== state.approval?.id) invalid();
    if (record.version > meta.version) {
      state.migration = { version:record.version, digest:record.digest, status:record.journal.status ?? 'running' };
      save();
    }
    return record;
  }
  function saveMigration(journal) {
    if (failed || recheck || state.stale || !currentApproval() || !journal ||
        journal.binding?.digest !== state.manifest?.digest || journal.binding?.approvalId !== state.approval?.id) invalid();
    const version = (state.migration?.version ?? 0) + 1;
    const record = { version, journal, digest: digest(journal) };
    clearReconciliation();
    write('migration-current', record);
    state.migration = { version, digest: record.digest, status: journal.status ?? 'running' };
    save();
    return record;
  }
  function clearReconciliation() {
    if (existsSync(join(dir,'reconciliation-current'))) unlinkSync(join(dir,'reconciliation-current'));
    delete state.reconciliation;
  }
  function currentReconciliation() {
    const meta=state.reconciliation;
    if(!meta)return null;
    const record=read('reconciliation-current');
    const migration=currentMigration();
    const executionDigest=migration?.journal?digest(migration.journal):null;
    if(!record||!integer(record.version)||record.version<meta.version||typeof record.digest!=='string'||
        digest(record.journal)!==record.digest||(record.version===meta.version&&record.digest!==meta.digest)||
        record.journal?.binding?.manifestDigest!==state.manifest?.digest||
        record.journal?.binding?.approvalId!==state.approval?.id||
        record.journal?.binding?.executionDigest!==executionDigest||
        !scopeMatches(record.journal?.binding?.scope))invalid();
    if(record.version>meta.version){state.reconciliation={version:record.version,digest:record.digest,
      status:record.journal.status??'running'};save();}
    return record;
  }
  function saveReconciliation(journal) {
    const migration=currentMigration();
    const executionDigest=migration?.journal?digest(migration.journal):null;
    if(failed||recheck||state.stale||!currentApproval()||!journal||
        journal.binding?.manifestDigest!==state.manifest?.digest||journal.binding?.approvalId!==state.approval?.id||
        journal.binding?.executionDigest!==executionDigest||!scopeMatches(journal.binding?.scope))invalid();
    const version=(state.reconciliation?.version??0)+1;
    const record={version,journal,digest:digest(journal)};
    write('reconciliation-current',record);
    state.reconciliation={version,digest:record.digest,status:journal.status??'running'};
    save();
    return record;
  }
  function saveApproval(manifestDigest) {
    if (failed || recheck || state.stale || !state.complete) throw new GuardrailError('approval_prerequisite_unmet');
    const plan=planningRecord();
    const planDigest=plan && digest(plan);
    const manifest=planDigest && currentManifest(planDigest);
    if (!plan?.ready || plan.blockers.length || plan.conflicts.length || !manifest || manifest.digest!==manifestDigest ||
        manifest.totals.unresolved || manifest.blockers?.length || !scopeMatches(manifest.scope))
      throw new GuardrailError('approval_prerequisite_unmet');
    const existing=currentApproval();
    if (existing?.manifestDigest===manifest.digest && existing.planDigest===planDigest) return existing;
    const record={id:randomUUID(),status:'approved',manifestDigest:manifest.digest,manifestVersion:manifest.version,
      schemaVersion:manifest.schemaVersion,planDigest,scope:approvalScope(),approvedAt:new Date().toISOString()};
    storeEvidence('approval-' + record.id,record);
    state.approval={status:'approved',id:record.id,manifestDigest:record.manifestDigest,manifestVersion:record.manifestVersion,
      schemaVersion:record.schemaVersion,planDigest:record.planDigest,approvedAt:record.approvedAt};
    save();
    try { audit('migration_approval_granted',{id:record.id,digest:record.manifestDigest,version:record.manifestVersion}); }
    catch {
      try { invalidateApproval('approval_audit_failed'); } catch {}
      throw new GuardrailError('approval_audit_failed');
    }
    return record;
  }
  function finishClassification(report) {
    const previous = state.classificationSlot;
    const slot = previous === 1 ? 0 : 1;
    const data = { ...report, basis: digest([state.fingerprint, state.global]) };
    if (Buffer.byteLength(JSON.stringify(data)) > 8388400) throw new GuardrailError('inventory_disk_or_size_limit');
    storeEvidence('classification-' + slot, data);
    if (previous !== undefined) state.disk -= Buffer.byteLength(JSON.stringify(read('classification-' + previous))) + 256;
    state.classification = report.summary;
    state.classificationSlot = slot;
    if (state.planning) invalidatePlanning('classification_evidence_changed');
    save();
    if (previous !== undefined) unlinkSync(join(dir, 'classification-' + previous));
  }
  function reopenComparison() {
    if (!state.global) return;
    if (state.planning) invalidatePlanning('duplicate_evidence_reopened');
    const file = join(dir, 'matches');
    check(file);
    state.disk -= Buffer.byteLength(JSON.stringify(read('matches'))) + 256;
    const slot = state.classificationSlot;
    if (slot !== undefined) {
      state.disk -= Buffer.byteLength(JSON.stringify(read('classification-' + slot))) + 256;
      delete state.classificationSlot;
      delete state.classification;
    }
    delete state.global;
    save();
    if (slot !== undefined) unlinkSync(join(dir, 'classification-' + slot));
    unlinkSync(file);
  }
  function recordFormat(report, index = state.formats?.done ?? 0) {
    const f = state.formats ??= { done: 0, files: 0, bytes: 0, issues: {}, types: {} };
    let replaced;
    if (index < f.done) {
      const old = evidence('formats', index);
      if (!old.issue || old.root !== report.root || old.index !== report.index || !f.issues[old.issue]) invalid();
      // Commit a replacement report before changing its checkpoint pointer.
      replaced = formatName(index);
      const next = 'formats-' + index + (state.formatVersions?.[index] ? '' : '-new');
      storeEvidence(next, report);
      state.disk -= Buffer.byteLength(JSON.stringify(old)) + 256;
      state.formatVersions ??= {};
      state.formatVersions[index] = !state.formatVersions[index];
      if (!--f.issues[old.issue]) delete f.issues[old.issue];
      delete state.comparison;
    } else {
      if (index !== f.done) invalid();
      storeEvidence('formats-' + f.done, report);
      f.done++;
    }
    if (report.issue) f.issues[report.issue] = (f.issues[report.issue] ?? 0) + 1;
    for (const row of report.entries ?? []) if (row.hash) {
      f.files++;
      f.bytes += row.size;
      f.types[row.type] = (f.types[row.type] ?? 0) + 1;
    }
    if (state.planning) invalidatePlanning('archive_evidence_changed');
    save();
    if (replaced) unlinkSync(join(dir, replaced));
  }
  function globalHashes() {
    const path = join(dir, 'logical-hashes');
    const result = new Map();
    if (!existsSync(path)) return result;
    check(path);
    for (const line of readFileSync(path, 'utf8').trimEnd().split('\n')) {
      if (!/^[a-f0-9]{144}$/.test(line) || digest([state.fingerprint, line.slice(0,128)]).slice(0,16) !== line.slice(128)) invalid();
      result.set(line.slice(0,64), line.slice(64,128));
    }
    return result;
  }
  function rememberLogical(key, hash) {
    const line = key + hash;
    const path = join(dir, 'logical-hashes');
    if (existsSync(path)) check(path);
    if (state.disk + 145 > limits.inventoryDiskBytes) throw new GuardrailError('inventory_disk_or_size_limit');
    appendFileSync(path, line + digest([state.fingerprint, line]).slice(0,16) + '\n', { mode: 0o600, flush: true });
    state.disk += 145;
  }
  function finishGlobal(report) {
    if (state.planning) invalidatePlanning('duplicate_evidence_changed');
    storeEvidence('matches', { ...report, basis: state.fingerprint });
    state.global = report.summary;
    save();
  }
  function reset() {
    recheck = false;
    invalidateApproval('mission_reset');
    const previous = state;
    totals = inventoryTotals();
    state = { ...blank(), spend: state.spend };
    save();
    for (let i = 0; i < previous.pages; i++) unlinkSync(join(dir, 'page-' + i));
    for (let i = 0; i < (previous.zip?.done ?? 0); i++) unlinkSync(join(dir, 'zip-' + i));
    for (let i = 0; i < (previous.formats?.done ?? 0); i++) unlinkSync(join(dir, 'formats-' + i + (previous.formatVersions?.[i] ? '-new' : '')));
    for (const name of ['matches', 'logical-hashes', 'classification-0', 'classification-1']) if (existsSync(join(dir, name))) unlinkSync(join(dir, name));
    for (const name of readdirSync(dir))
      if (name === 'planning' || /^manifest-\d+$/.test(name) || name === 'migration-current' || name==='reconciliation-current') unlinkSync(join(dir, name));
    delete state.migration;
    delete state.reconciliation;
    save();
    clearHashes();
  }
  const hashes = new Map();
  function clearHashes() {
    hashes.clear();
    if (existsSync(join(dir, 'hashes'))) unlinkSync(join(dir, 'hashes'));
  }
  function previousHashes() {
    const prior = new Map();
    const journal = join(dir, 'hashes');
    if (existsSync(journal)) {
      check(journal);
      for (const line of readFileSync(journal, 'utf8').trimEnd().split('\n')) {
        if (!/^[a-f0-9]{144}$/.test(line) || digest(line.slice(0, 128)).slice(0, 16) !== line.slice(128)) invalid();
        prior.set(line.slice(0, 64), line.slice(64, 128));
      }
    }
    return prior;
  }
  function cached(objects) {
    hashes.clear();
    const prior = previousHashes();
    if (!prior.size) return hashes;
    for (const object of objects) {
      const key = digest([id, state.offset, object]);
      if (prior.has(key)) {
        hashes.set(object.key, prior.get(key));
        prior.delete(key);
      }
    }
    if (prior.size) invalid();
    return hashes;
  }
  function rememberedObjects() {
    const prior = previousHashes();
    const known = new Map();
    // Match exact raw listing records in this mission and original batch.
    for (let p = state.offset; prior.size && p < state.pages; p++) {
      for (const object of read('page-' + p)) {
        const key = digest([id, state.offset, object]);
        if (prior.has(key)) {
          known.set(rootRecord(scope, object).id, prior.get(key));
          prior.delete(key);
        }
      }
    }
    if (prior.size) invalid();
    return known;
  }
  function remember(object, hash) {
    const record = digest([id, state.offset, object]) + hash;
    appendFileSync(join(dir, 'hashes'), record + digest(record).slice(0, 16) + '\n', { mode: 0o600, flush: true });
  }
  function checkpoint(index, result) {
    state.verified += result.verifiedSets.length;
    state.skipped += result.unverifiedFiles;
    state.nextGroup = index + 1;
    save();
  }
  return { classificationRows, globalReport, planningRecord, savePlanning, currentManifest, saveManifest, currentApproval, saveApproval,
    currentMigration, saveMigration, currentReconciliation, saveReconciliation,
    declineApproval() { return invalidateApproval('user_declined'); },
    finishClassification, reopenComparison, rememberedObjects, evidence, recordFormat, globalHashes, rememberLogical, finishGlobal, close, save, append, logicalPage, recordZip, window, reset, summary, cached, remember, checkpoint,
    get recheck() { return recheck; },
    checked() {
      recheck = false;
      currentApproval();
      if (state.reconciliation) {
        clearReconciliation();
        save();
        audit('reconciliation_requires_revalidation', { digest:state.manifest?.digest });
      }
    },
    invalidate() {
      if (state.planning || state.manifest) invalidatePlanning('source_changed');
      else invalidateApproval('source_changed');
      state.stale = true;
      state.complete = false;
      delete state.assessment;
      state.verified = state.skipped = state.nextGroup = state.offset = 0;
      save();
    },
    matches(index, objects) { return digest(read('page-' + index)) === digest(objects); },
    assess(text) {
      if (nextAction(state) !== 'assess' || !text.trim()) invalid();
      state.assessment = { basis: state.fingerprint, text, at: Date.now() };
      save();
    },
    get state() { return state; },
    advance(end) {
      clearHashes();
      state.offset = end;
      state.nextGroup = 0;
      save();
    },
  };
}
