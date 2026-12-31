import { createHash } from 'node:crypto';
import { logicalInventory } from './global.mjs';
import { GuardrailError } from './s3.mjs';

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const blocker = reason => ({ code: reason });

function entryParts(entries,index) {
  const parts=[];
  while(index!==null){const entry=entries[index];if(!entry||parts.length>5)throw new GuardrailError('invalid_checkpoint');parts.unshift(entry.path);index=entry.parent;}
  return parts;
}

export function planningInventory(mission) {
  const files=logicalInventory(mission);
  let source=0,zip=0,format=0;
  for(let page=0;page<mission.state.pages;page++) for(const root of mission.logicalPage(page)) {
    if(root.type==='zip') {
      const zipIndex=zip++;
      if(zipIndex >= (mission.state.zip?.done ?? 0)) {
        files.push({root,parts:[root.path],size:root.source.size,ref:[source,null,null],key:digest([root.id,null,null]),hash:null,issue:'zip_inspection_incomplete'});
        source++;
        continue;
      }
      const report=mission.evidence('zip',zipIndex);
      for(const [index,entry] of report.entries.entries()) if(entry.issue) {
        const parts=[root.path,...entryParts(report.entries,index)];
        if(entry.issue==='unsupported_archive') {
          const extraIndex=format++;
          const extra=extraIndex < (mission.state.formats?.done ?? 0) ? mission.evidence('formats',extraIndex) :
            { issue:'additional_archive_inspection_incomplete' };
          if(extra.issue) files.push({root,parts,size:entry.size??0,ref:[source,index,null],key:digest([root.id,index,null]),hash:null,issue:extra.issue});
        } else files.push({root,parts,size:entry.size??0,ref:[source,index,null],key:digest([root.id,index,null]),hash:null,issue:entry.issue});
      }
    } else if(root.type==='archive') {
      const formatIndex=format++;
      const report=formatIndex < (mission.state.formats?.done ?? 0) ? mission.evidence('formats',formatIndex) :
        { issue:'additional_archive_inspection_incomplete' };
      if(report.issue) files.push({root,parts:[root.path],size:root.source.size,ref:[source,null,null],key:digest([root.id,null,null]),hash:null,issue:report.issue});
    }
    source++;
  }
  return files;
}

const validKey = value => typeof value === 'string' && value.length > 0 && value.length <= 1024 &&
  !value.startsWith('/') && !value.includes('\\') && !value.split('/').some(part => !part || part === '.' || part === '..') && !/[\p{C}]/u.test(value);
export const PLAN_PAGE_SIZE = 100;
const manifestableBlockers = new Set(['uncertain_classification_requires_resolution','duplicate_candidates_unverified',
  'unresolved_dispositions','duplicate_coverage_incomplete','classification_coverage_incomplete','planning_questions_unresolved']);

export function withPlanningQuestionStatus(plan) {
  const suggestions = plan.suggestion?.pages ? Object.values(plan.suggestion.pages) : plan.suggestion ? [plan.suggestion] : [];
  const hasQuestions = suggestions.some(page => (page.questions?.length ?? 0) > 0);
  const blockers = (plan.blockers ?? []).filter(item => item.code !== 'planning_questions_unresolved');
  if (hasQuestions) blockers.push(blocker('planning_questions_unresolved'));
  return { ...plan, blockers, ready: plan.complete && blockers.length === 0,
    manifestEligible: plan.complete && blockers.every(item => manifestableBlockers.has(item.code)) };
}

export function planningPrompt(plan, page = 0) {
  const allItems = Array.isArray(plan.items) ? plan.items : Object.entries(plan.items).map(([id,item]) => ({id,...item}));
  const pageCount = Math.ceil(allItems.length / PLAN_PAGE_SIZE);
  if (!Number.isSafeInteger(page) || page < 0 || page >= pageCount) throw new GuardrailError('invalid_planning_page');
  const offset = page * PLAN_PAGE_SIZE;
  const rows = allItems.slice(offset, offset + PLAN_PAGE_SIZE).map(({ id, sourcePath, destinationPath, size, archived, evidence, metadata }) =>
    ({ id, sourcePath, currentDestination: destinationPath, size, archived, evidence, metadata }));
  return JSON.stringify({ task: 'Suggest a logical destination folder structure and destination path improvements for the reviewed occurrences.',
    scope: { page, pageCount, offset, occurrencesProvided: rows.length, totalOccurrences: allItems.length }, occurrences: rows,
    userContext: plan.userContext ?? [],
    rules: ['Suggestions only. Do not change dispositions or exclude any occurrence.',
      'Use only provided occurrence IDs. Do not claim facts beyond supplied evidence.',
      'Ask a user question only when its answer would resolve a concrete grouping, naming or preservation-context uncertainty.',
      'Return strict JSON with keys folders, mappings, questions. No markdown.'] });
}

export function validatePlanningSuggestion(plan, output, page = 0) {
  let value;
  try { value = JSON.parse(output); } catch { throw new GuardrailError('invalid_planning_suggestion'); }
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !['folders','mappings','questions'].includes(key)) ||
      !Array.isArray(value.folders) || value.folders.length > 50 ||
      !Array.isArray(value.mappings) || value.mappings.length > 100 ||
      !Array.isArray(value.questions) || value.questions.length > 10) throw new GuardrailError('invalid_planning_suggestion');
  const allItems = Array.isArray(plan.items) ? plan.items : Object.entries(plan.items).map(([id,item]) => ({id,...item}));
  const pageCount = Math.ceil(allItems.length / PLAN_PAGE_SIZE);
  if (!Number.isSafeInteger(page) || page < 0 || page >= pageCount) throw new GuardrailError('invalid_planning_page');
  const pageItems = allItems.slice(page * PLAN_PAGE_SIZE, (page + 1) * PLAN_PAGE_SIZE);
  const ids = new Set(pageItems.map(item => item.id));
  const text = (input, max) => typeof input === 'string' && input.length > 0 && input.length <= max && !/[\p{C}]/u.test(input);
  const occurrences = input => Array.isArray(input) && input.length > 0 && input.length <= 100 &&
    input.every(id => typeof id === 'string' && ids.has(id)) && new Set(input).size === input.length;
  const folders = value.folders.map(row => {
    if (!row || typeof row !== 'object' || Array.isArray(row) || Object.keys(row).some(key => !['path','rationale','occurrenceIds'].includes(key)) ||
        !validKey(row.path) || !text(row.rationale, 1000) || !occurrences(row.occurrenceIds)) throw new GuardrailError('invalid_planning_suggestion');
    return { path: row.path, rationale: row.rationale, occurrenceIds: row.occurrenceIds };
  });
  const mappings = value.mappings.map(row => {
    if (!row || typeof row !== 'object' || Array.isArray(row) || Object.keys(row).some(key => !['id','destinationPath','rationale'].includes(key)) ||
        typeof row.id !== 'string' || !ids.has(row.id) || !validKey(row.destinationPath) || !text(row.rationale, 1000))
      throw new GuardrailError('invalid_planning_suggestion');
    return { id: row.id, destinationPath: row.destinationPath, rationale: row.rationale };
  });
  const questions = value.questions.map(row => {
    if (!row || typeof row !== 'object' || Array.isArray(row) || Object.keys(row).some(key => !['id','question','why','occurrenceIds'].includes(key)) ||
        !/^[a-z0-9-]{1,64}$/.test(row.id) || !text(row.question, 500) || !text(row.why, 500) || !occurrences(row.occurrenceIds))
      throw new GuardrailError('invalid_planning_suggestion');
    return { id: `p${page}-${row.id}`, page, question: row.question, why: row.why, occurrenceIds: row.occurrenceIds };
  });
  if (new Set(questions.map(row => row.id)).size !== questions.length) throw new GuardrailError('invalid_planning_suggestion');
  if (new Set(mappings.map(row => row.id)).size !== mappings.length) throw new GuardrailError('invalid_planning_suggestion');
  return { version: 1, page, pageCount, scopeCount: pageItems.length, totalCount: allItems.length, folders, mappings, questions, at: Date.now() };
}

function evidenceBlockers(state) {
  const out = [];
  if (!state.complete) out.push(blocker('scan_incomplete'));
  if (!state.assessment) out.push(blocker('assessment_missing'));
  if (state.stale) out.push(blocker('source_stale'));
  const zipCount = state.types?.zip?.count ?? 0;
  if ((state.zip?.done ?? 0) < zipCount) out.push(blocker('zip_inspection_incomplete'));
  const extra = (state.types?.archive?.count ?? 0) + (state.zip?.issues?.unsupported_archive ?? 0);
  if ((state.formats?.done ?? 0) < extra) out.push(blocker('additional_archive_inspection_incomplete'));
  if (!state.global) out.push(blocker('duplicate_verification_missing'));
  if (!state.classification) out.push(blocker('classification_missing'));
  if (state.global?.incomplete) out.push(blocker('duplicate_coverage_incomplete'));
  if (state.classification?.incomplete) out.push(blocker('classification_coverage_incomplete'));
  return out;
}

export function makePlan(mission, options = {}) {
  if (!mission || mission.state.stale || mission.recheck) throw new GuardrailError('planning_evidence_unavailable');
  const state = mission.state;
  const blockers = evidenceBlockers(state);
  if ((state.classification?.totals?.review?.count ?? 0) > 0) blockers.push(blocker('uncertain_classification_requires_resolution'));
  if ((state.global?.unknown ?? 0) > 0) blockers.push(blocker('duplicate_candidates_unverified'));
  const existing = mission.planningRecord?.();
  const inventory = planningInventory(mission);
  const saved = existing?.items ?? {};
  const items = inventory.map(file => {
    const id = file.key;
    const prior = saved[id];
    return { id, sourcePath: file.parts.join('/'), ancestry: file.parts.slice(0, -1),
      size: file.size, sourceType: file.root.type, archived: file.parts.length > 1,
      metadata: { modified: file.modified ?? file.root.source?.modified ?? null,
        storageClass: file.root.source?.storageClass ?? null },
      destinationPath: prior?.destinationPath ?? file.parts.join('/'),
      disposition: prior?.disposition ?? (file.issue ? 'unresolved' : file.parts.length > 1 ? 'extract-preserve' : 'preserve'),
      rationale: prior?.rationale ?? (file.issue ? `Unresolved archive evidence: ${file.issue}` : 'Preserve by default until supported evidence and user context justify a change.'),
      evidence: file.issue ? 'unresolved-archive-evidence' : file.hash ? 'verified-content-hash' : 'inventory-metadata',
      unresolvedReason: file.issue };
  });
  const updates = options.updates ?? [];
  if (!Array.isArray(updates) || updates.length > 100 || updates.some(u => !u || typeof u !== 'object' ||
      Object.keys(u).some(k => !['id','destinationPath','disposition','rationale'].includes(k)) ||
      typeof u.id !== 'string' || !/^[a-f0-9]{64}$/.test(u.id))) throw new GuardrailError('invalid_plan_update');
  for (const update of updates) {
    const item = items.find(row => row.id === update.id);
    if (!item) throw new GuardrailError('unknown_plan_occurrence');
    if (update.destinationPath !== undefined) {
      if (typeof update.destinationPath !== 'string' || !update.destinationPath || update.destinationPath.length > 1024 ||
          update.destinationPath.startsWith('/') || update.destinationPath.includes('\\') ||
          update.destinationPath.split('/').some(part => !part || part === '.' || part === '..') || /[\p{C}]/u.test(update.destinationPath))
        throw new GuardrailError('invalid_destination_key');
      item.destinationPath = update.destinationPath;
    }
    if (update.disposition !== undefined) {
      if (!['preserve','extract-preserve','exclude-duplicate','exclude-unnecessary','unresolved'].includes(update.disposition))
        throw new GuardrailError('invalid_plan_disposition');
      if ((item.archived && update.disposition === 'preserve') || (!item.archived && update.disposition === 'extract-preserve'))
        throw new GuardrailError('disposition_source_mismatch');
      if (update.disposition === 'exclude-duplicate' && (!state.global || !fileVerifiedDuplicate(mission, item.id)))
        throw new GuardrailError('duplicate_exclusion_unverified');
      if (update.disposition === 'exclude-unnecessary' && !fileClassifiedUnnecessary(mission, item.id))
        throw new GuardrailError('unnecessary_exclusion_unverified');
      item.disposition = update.disposition;
    }
    if (update.rationale !== undefined) {
      if (typeof update.rationale !== 'string' || update.rationale.length > 1000 || /[\p{C}]/u.test(update.rationale))
        throw new GuardrailError('invalid_plan_rationale');
      item.rationale = update.rationale;
    }
  }
  const keys = new Map();
  for (const item of items) if (!item.disposition.startsWith('exclude-') && item.disposition !== 'unresolved') {
    const normalized = item.destinationPath.normalize('NFC').toLocaleLowerCase('en');
    keys.set(normalized, [...(keys.get(normalized) ?? []), item.id]);
  }
  const conflicts = [...keys.values()].filter(ids => ids.length > 1);
  if (state.global) {
    const byRef = new Map(inventory.map(file => [JSON.stringify(file.ref), file.key]));
    for (const group of mission.globalReport().groups) {
      const ids = group[1].map(ref => byRef.get(JSON.stringify(ref))).filter(Boolean);
      const retained = ids.some(id => !items.find(item => item.id === id)?.disposition.startsWith('exclude-'));
      if (!retained && ids.length) blockers.push(blocker('duplicate_set_without_retained_copy'));
    }
  }
  const bytes = items.filter(item => !item.disposition.startsWith('exclude-') && item.disposition !== 'unresolved')
    .reduce((sum,item) => sum + item.size, 0);
  if (!Number.isSafeInteger(bytes)) throw new GuardrailError('planning_size_limit');
  const rates = options.rates;
  const retainedIds = new Set(items.filter(item => !item.disposition.startsWith('exclude-') && item.disposition !== 'unresolved').map(item => item.id));
  const sourceObjects = new Map(inventory.filter(file => retainedIds.has(file.key)).map(file => [file.root.id, file.root]));
  const readBytes = [...sourceObjects.values()].reduce((sum, root) => sum + root.source.size, 0);
  const getRequests = sourceObjects.size;
  const putRequests = items.filter(item => !item.disposition.startsWith('exclude-') && item.disposition !== 'unresolved').length;
  const migrationUsd = rates ? readBytes / 1e9 * rates.egress +
    [...sourceObjects.values()].reduce((sum, root) => sum + (root.source.storageClass && root.source.storageClass !== 'STANDARD' ? root.source.size / 1e9 * rates.retrieval : 0), 0) +
    getRequests * rates.gets / 1000 + putRequests * rates.puts / 1000 : null;
  const storageUsdPerMonth = rates ? bytes / 1e9 * rates.storagePerGbMonth : null;
  const cost = rates ? { available: !items.some(item => item.disposition === 'unresolved'),
    ...(items.some(item => item.disposition === 'unresolved') && { reason: 'Resolve remaining dispositions for a complete estimate.' }),
    oneTimeMigrationUsd: migrationUsd === null ? null : Math.round(migrationUsd * 1e9) / 1e9,
    destinationStorageUsdPerMonth: storageUsdPerMonth === null ? null : Math.round(storageUsdPerMonth * 1e9) / 1e9,
    assumptions: { ...rates, destinationStorageClass: 'STANDARD', sourceReadBytes: readBytes,
      sourceGetRequests: getRequests, destinationPutRequests: putRequests } } : { available: false, reason: 'No configured migration pricing assumptions.' };
  if (conflicts.length) blockers.push(blocker('destination_key_conflicts'));
  if (items.some(item => item.disposition === 'unresolved')) blockers.push(blocker('unresolved_dispositions'));
  const plan = { version: 1, items: Object.fromEntries(items.map(({id,...item}) => [id,item])),
    conflicts, totals: { occurrences: items.length, preserve: items.filter(i => ['preserve','extract-preserve'].includes(i.disposition)).length,
      excluded: items.filter(i => i.disposition.startsWith('exclude-')).length, unresolved: items.filter(i => i.disposition === 'unresolved').length,
      destinationBytes: bytes, sourceBytes: state.bytes }, estimates: { cost },
    userContext: existing?.userContext ?? [], suggestion: updates.length ? null : existing?.suggestion ?? null,
    blockers, complete: items.length === inventory.length,
    ready: items.length === inventory.length && blockers.length === 0,
    manifestEligible: items.length === inventory.length && blockers.every(item=>manifestableBlockers.has(item.code)),
    basis: digest([state.fingerprint,state.global,state.classification,state.formats,state.zip]) };
  const current = withPlanningQuestionStatus(plan);
  mission.savePlanning(current);
  return { ...current, items: items.map(({id,...item}) => ({id,...item})) };
}

function fileVerifiedDuplicate(mission, id) {
  const report = mission.globalReport();
  const file = logicalInventory(mission).find(row => row.key === id);
  return Boolean(file && report.groups.some(group => group[1].some(ref => JSON.stringify(ref) === JSON.stringify(file.ref))));
}
function fileClassifiedUnnecessary(mission, id) {
  const file = logicalInventory(mission).find(row => row.key === id);
  if (!file) return false;
  return (mission.classificationRows().system ?? []).some(row => JSON.stringify(row.ref) === JSON.stringify(file.ref));
}
