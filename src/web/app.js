const $ = selector => document.querySelector(selector);
let code, revision, provider, stopped = false;
let explorePage = 0, planPage = 0, planResult;
const planEdits = new Map();
let manifestPageNumber = 0, currentManifestDigest, currentApprovalStatus = null, restoringManifest = false;
let migrationPollToken = 0;
let reconciliationPollToken = 0;
const status = message => $('#status').textContent = message;
let check;
function duration(seconds) {
  const n = Math.floor(seconds);
  return n >= 3600 ? Math.floor(n / 3600) + ' h ' + Math.floor(n % 3600 / 60) + ' min' :
    n >= 60 ? Math.floor(n / 60) + ' min ' + n % 60 + ' s' : n + ' s';
}
function tick() {
  const now = performance.now();
  const v = check.batch;
  let estimate = check.verify ? 'Estimating comparison time…' : 'Time remaining unknown';
  if (!$('#approval').hidden) estimate = 'Waiting for your decision';
  else if ((check.archives || check.formats) && check.completed && check.remaining) {
    const seconds = Math.ceil((now - check.started) / 1000 * check.remaining / check.completed);
    estimate = 'About ' + duration(seconds) + ' left if archives take similar time';
  }
  else if (v) {
    const elapsed = (now - check.since) / 1000;
    if (v.read >= v.total) estimate = 'Finishing checks…';
    else if (now - check.updated > 15000) estimate = 'Waiting for data · time estimate unavailable';
    else if (elapsed >= 3 && v.read > 0) {
      const remaining = Math.ceil(elapsed * (v.total - v.read) / v.read);
      estimate = 'About ' + duration(remaining) + ' left at current speed';
    }
    if (!v.global && v.end < v.pages) estimate += ' · Later batches not estimated';
  }
  $('#timing').textContent = duration((now - check.started) / 1000) + ' elapsed · ' + estimate;
}
function showCounts(counts) {
  const row = $('#comparisonCounts');
  row.hidden = !counts;
  if (counts) row.textContent = number(counts.total) + ' candidates · ' + number(counts.completed) +
    ' completed · ' + number(counts.remaining) + ' remaining · ' + number(counts.failed) + ' failed';
}
function archiveIssue(reason) {
  return ({
    archive_integrity_or_format: 'The earlier reader did not record the exact cause. Retry for a more specific diagnosis.',
    archive_checksum_unavailable: 'The reader could not independently verify the archive checksum.',
    archive_checksum_failed: 'The archive checksum did not match.',
    archive_truncated: 'The archive ended before all expected data was read.',
    unsupported_solid_archive: 'The reader cannot decode this solid archive.',
    missing_archive_volume: 'This archive requires additional volumes.',
    archive_name_encoding: 'The reader cannot decode an entry name safely.',
    unsupported_compression: 'The archive uses an unsupported compression method.',
    archive_open_failed: 'The reader could not open the archive.',
    archive_header_failed: 'The reader could not read an archive header.',
    archive_payload_failed: 'The reader could not decode an entry.',
    encrypted: 'The archive is encrypted.',
    aws_request_timeout: 'The S3 read timed out after retries.',
  })[reason] ?? reason.replaceAll('_', ' ');
}
function showVerification(v) {
  if (v.counts) showCounts(v.counts);
  const meter = $('#meter');
  check.updated = performance.now();
  if (check.batch?.start !== v.start) check.since = check.updated;
  check.batch = v;
  $('#activity').textContent = v.global ? 'Comparing logical file ' + number(v.current) + ' of ' + number(v.files) : 'Comparing files · Pages ' + v.start + '–' + v.end + ' of ' + v.pages +
    ' · Group ' + v.group + ' of ' + v.groups;
  meter.max = Math.max(1, v.total);
  meter.value = v.read;
  $('#volumeRead').textContent = gb(v.read) + ' of ' + gb(v.total) + ' processed · ' +
    number(v.hashed) + ' of ' + number(v.files) + ' candidates hashed this run' +
    (v.cached ? ' · ' + number(v.cached) + ' saved hashes reused' : '');
  tick();
}
window.addEventListener('pagehide', () => {
  if (revision) request('/end', { revision }).catch(() => {});
});
async function request(path, data) {
  const response = await fetch(path, { method: 'POST', keepalive: path === '/end', headers: {
    'Content-Type': 'application/json', Authorization: 'Bearer ' + code,
  }, body: JSON.stringify(data) });
  if (!response.ok) throw new Error();
  return response;
}
async function runExplore(page = 0) {
  const query = $('#exploreQuery').value;
  const type = $('#exploreType').value.trim();
  const archived = $('#exploreArchived').value;
  const payload = { revision, page, query, folder: $('#exploreFolder').value.trim() };
  if (type) payload.type = type;
  if (archived) payload.archived = archived === 'true';
  for (const [id, key] of [['exploreMin','minSize'],['exploreMax','maxSize']])
    if ($('#' + id).value !== '') payload[key] = Number($('#' + id).value);
  for (const [id,key] of [['exploreDuplicate','duplicate'],['exploreClassification','classification']])
    if ($('#' + id).value) payload[key] = $('#'+id).value;
  const response = await request('/explore', payload);
  const result = await response.json();
  if (!page) $('#exploreResults').replaceChildren();
  if (!page) {
    $('#exploreFolders').replaceChildren();
    for (const folder of result.folders) { const li = document.createElement('li'); li.textContent = folder; $('#exploreFolders').append(li); }
    $('#exploreGaps').textContent = result.gaps.length ? 'Unresolved coverage · ' + result.gaps.map(g => g.reason.replaceAll('_',' ') + ' (' + g.count + ')').join(', ') : '';
  }
  for (const item of result.items) {
    const li = document.createElement('li');
    const title = document.createElement('strong'); title.textContent = item.path;
    const detail = document.createElement('p'); detail.textContent = `${item.size} bytes · ${item.archived ? 'archive entry' : 'standalone'} · ${item.duplicate} duplicate status · ${item.classification} classification · ${item.evidence}`;
    const button = document.createElement('button'); button.textContent = 'Inspect evidence';
    button.addEventListener('click', async () => {
      try { const response = await request('/explore-detail', { revision, id:item.id }); const evidence = await response.json(); detail.textContent = `${evidence.size} bytes · ${evidence.ancestry.join(' → ') || 'standalone'} · ${evidence.evidence} · ${evidence.duplicate} · ${evidence.classification}${evidence.rule ? ' · rule ' + evidence.rule : ''}`; }
      catch { detail.textContent = 'Evidence is stale or unavailable. Search again.'; }
    });
    li.append(title, detail, button); $('#exploreResults').append(li);
  }
  explorePage = page;
  $('#exploreStatus').textContent = `${number(result.total)} matching occurrences${result.incomplete ? ' · saved evidence is incomplete' : ''}`;
  $('#exploreMore').hidden = !result.more;
}
$('#exploreForm').addEventListener('submit', async event => {
  event.preventDefault();
  try { await runExplore(0); } catch { $('#exploreStatus').textContent = 'Could not search current saved evidence. Refresh the mission and try again.'; }
});
$('#exploreMore').addEventListener('click', async () => {
  try { await runExplore(explorePage + 1); } catch { $('#exploreStatus').textContent = 'Saved evidence changed. Search again to refresh results.'; }
});
$('#buildPlan').addEventListener('click', async () => {
  try {
    const result = await (await request('/plan', {revision, updates:[]})).json();
    showPlanResult(result);
  } catch { $('#planningStatus').textContent = 'Planning evidence is unavailable or stale. Complete the required investigation steps and retry.'; }
});
function planningSuggestionPages(suggestion) {
  if(suggestion?.pages) return suggestion.pages;
  return suggestion?.folders ? {0:suggestion} : {};
}
function renderPlanItems() {
  if(!planResult) return;
  const items=planResult.items, pageCount=Math.max(1,Math.ceil(items.length/100));
  planPage=Math.min(planPage,pageCount-1);
  $('#planPageStatus').textContent=items.length ? `Occurrences ${planPage*100+1}–${Math.min(items.length,(planPage+1)*100)} of ${items.length} · page ${planPage+1} of ${pageCount}` : 'No logical occurrences in the current inventory.';
  $('#planPagePrevious').hidden=planPage===0; $('#planPageNext').hidden=planPage+1>=pageCount;
  $('#planningItems').replaceChildren();
  for(const item of items.slice(planPage*100,(planPage+1)*100)) {
    const edit=planEdits.get(item.id);
    const li=document.createElement('li'); const label=document.createElement('label'); label.textContent=item.sourcePath+' → ';
    const path=document.createElement('input'); path.value=edit?.destinationPath??item.destinationPath; path.maxLength=1024; path.dataset.id=item.id; path.className='planPath'; label.append(path);
    const disposition=document.createElement('select'); disposition.dataset.id=item.id; disposition.className='planDisposition';
    for(const value of ['preserve','extract-preserve','exclude-duplicate','exclude-unnecessary','unresolved']) { const option=document.createElement('option'); option.value=value; option.textContent=value; option.selected=value===(edit?.disposition??item.disposition); disposition.append(option); }
    const capture=()=>planEdits.set(item.id,{destinationPath:path.value,disposition:disposition.value});
    path.addEventListener('input',capture); disposition.addEventListener('change',capture);
    li.append(label,disposition,document.createTextNode(` · ${item.size} bytes · ${item.evidence}`)); $('#planningItems').append(li);
  }
}
function renderPlanningSuggestion(suggestion, userContext = []) {
  const pages=planningSuggestionPages(suggestion), current=pages[planPage];
  const panel=$('#planningSuggestion');
  panel.hidden=!current && !(userContext?.length);
  $('#suggestedFolders').replaceChildren(); $('#suggestedMappings').replaceChildren(); $('#planningQuestions').replaceChildren();
  if(current) {
    const completed=Object.keys(pages).length;
    $('#suggestionScope').textContent=`Agent suggestions cover page ${planPage+1} of ${suggestion.pageCount} · ${current.scopeCount} occurrences on this page · ${completed} of ${suggestion.pageCount} pages suggested · ${userContext?.length ?? 0} saved planning-context answers. Suggestions are not evidence or approved changes.`;
    for(const folder of current.folders) {
      const li=document.createElement('li');
      li.textContent=`${folder.path} · ${folder.rationale} · based on ${folder.occurrenceIds.length} occurrences`;
      $('#suggestedFolders').append(li);
    }
    for(const mapping of current.mappings) {
      const li=document.createElement('li');
      const item=document.createElement('span'); item.textContent=`${mapping.destinationPath} · ${mapping.rationale} `;
      const apply=document.createElement('button'); apply.type='button'; apply.textContent='Apply this path';
      apply.addEventListener('click',async()=>{
        apply.disabled=true;
        try { planEdits.delete(mapping.id); const changed=await (await request('/plan',{revision,updates:[{id:mapping.id,destinationPath:mapping.destinationPath}]})).json(); showPlanResult(changed); }
        catch { $('#suggestionStatus').textContent='The suggested path was rejected by plan validation. Review the current mapping.'; }
        finally { apply.disabled=false; }
      });
      li.append(item,apply); $('#suggestedMappings').append(li);
    }
    for(const question of current.questions) {
      const form=document.createElement('form'); form.className='planningQuestion';
      const prompt=document.createElement('p'); prompt.textContent=question.question;
      const why=document.createElement('p'); why.textContent='What this informs: '+question.why;
      const input=document.createElement('textarea'); input.maxLength=2000; input.required=true; input.setAttribute('aria-label','Answer to planning question');
      const submit=document.createElement('button'); submit.textContent='Save answer and refine suggestions';
      form.append(prompt,why,input,submit);
      form.addEventListener('submit',async event=>{
        event.preventDefault(); submit.disabled=true;
        try { await request('/planning-answer',{revision,questionId:question.id,answer:input.value}); $('#suggestionStatus').textContent='Planning context saved separately from storage evidence. Refining suggestions…'; await run('plan-suggest',undefined,question.page ?? planPage); }
        catch { $('#suggestionStatus').textContent='The answer could not be saved. Refresh the current plan and retry.'; }
        finally { submit.disabled=false; }
      });
      $('#planningQuestions').append(form);
    }
  } else $('#suggestionScope').textContent=userContext?.length ? 'No agent suggestion is saved for this page yet.' : '';
  $('#planningContext').replaceChildren();
  for(const row of userContext ?? []) { const li=document.createElement('li'); li.textContent=`Context, not storage evidence · ${row.question} Answer: ${row.answer}`; $('#planningContext').append(li); }
  $('#planningContextDetails').hidden=!(userContext?.length);
}
function showPlanResult(result) {
  if(!Array.isArray(result.items)) result={...result,items:Object.entries(result.items??{}).map(([id,item])=>({id,...item}))};
  planResult=result;
  const estimate=result.estimates?.cost;
  const assumptions=estimate?.assumptions;
  $('#planningAssumptions').textContent=assumptions ? `Planning assumptions: source transfer and non-Standard retrieval rates ${usd(assumptions.egress)} and ${usd(assumptions.retrieval)} per decimal GB, ${usd(assumptions.gets)} per 1,000 GETs, ${usd(assumptions.puts)} per 1,000 PUTs, and ${usd(assumptions.storagePerGbMonth)} per decimal GB-month of destination Standard storage. Reads ${assumptions.sourceGetRequests} source objects (${gb(assumptions.sourceReadBytes)} compressed); writes ${assumptions.destinationPutRequests} retained logical occurrences (${gb(result.totals.destinationBytes)} expanded).` : '';
  const estimateText=estimate?.available ? ` · estimated migration ${usd(estimate.oneTimeMigrationUsd)} · destination storage ${usd(estimate.destinationStorageUsdPerMonth)}/month` : estimate?.reason ? ` · cost estimate incomplete: ${estimate.reason}` : '';
  $('#planningStatus').textContent = `${result.totals.occurrences} occurrences accounted for · ${result.totals.preserve} retained · ${result.totals.excluded} excluded · ${result.totals.unresolved} unresolved · ${gb(result.totals.destinationBytes)} estimated expanded destination size${estimateText} · ${result.ready ? 'Ready for manifest generation' : result.manifestEligible ? 'Manifest available for review with blockers' : 'Planning blocked'}`;
  $('#createManifest').hidden=!result.manifestEligible;
  $('#planningBlockers').replaceChildren();
  for(const blocker of result.blockers) { const li=document.createElement('li'); li.textContent=blocker.code.replaceAll('_',' '); $('#planningBlockers').append(li); }
  renderPlanItems();
  $('#savePlan').hidden=!result.items.length; $('#suggestPlan').hidden=!result.complete || !result.items.length;
  renderPlanningSuggestion(result.suggestion,result.userContext);
}
$('#planPagePrevious').addEventListener('click',()=>{planPage--;renderPlanItems();renderPlanningSuggestion(planResult?.suggestion,planResult?.userContext);});
$('#planPageNext').addEventListener('click',()=>{planPage++;renderPlanItems();renderPlanningSuggestion(planResult?.suggestion,planResult?.userContext);});
$('#suggestPlan').addEventListener('click',async()=>{
  if(!planResult) return;
  const pages=Math.ceil(planResult.items.length/100);
  for(let page=0;page<pages;page++) {
    if(planningSuggestionPages(planResult.suggestion)[page]) continue;
    planPage=page; renderPlanItems(); renderPlanningSuggestion(planResult.suggestion,planResult.userContext);
    $('#suggestionStatus').textContent=`Asking the agent to suggest organization for occurrence page ${page+1} of ${pages}…`;
    await run('plan-suggest',undefined,page);
    if(!planningSuggestionPages(planResult?.suggestion)[page]) { $('#suggestionStatus').textContent=`Suggestions stopped at page ${page+1}. Review the status and retry when ready.`; return; }
  }
  $('#suggestionStatus').textContent='Agent suggestions cover every occurrence page. Review them page by page.';
});
$('#createManifest').addEventListener('click', async () => {
  try {
    const response = await request('/manifest',{revision});
    if (!response.ok) throw new Error();
    renderManifest(await response.json());
  } catch { $('#manifestStatus').textContent='Manifest generation is blocked by an incomplete or changed plan.'; }
});
function renderManifest(result) {
  currentManifestDigest=result.digest; manifestPageNumber=0;
  const source=result.scope?.source, destination=result.scope?.destination;
  const cost=result.estimates?.cost;
  const costText=cost?.available ? ` · estimated migration ${usd(cost.oneTimeMigrationUsd)} · destination storage ${usd(cost.destinationStorageUsdPerMonth)}/month` : cost?.reason ? ` · cost estimate incomplete: ${cost.reason}` : '';
  $('#manifestStatus').textContent=`Manifest v${result.version} · schema ${result.schemaVersion} · ${result.total} occurrences · SHA-256 ${result.digest} · ${gb(result.totals.destinationExpandedBytes)} expanded destination estimate${costText} · ${result.readyForApproval ? 'ready for explicit approval' : result.totals.unresolved+' unresolved, '+result.blockers.length+' blockers, approval blocked'}`;
  $('#manifestItems').replaceChildren();
  appendManifestItems(result.items);
  $('#manifestMore').hidden=!result.more;
  $('#migrationApproval').hidden=!result.readyForApproval || currentApprovalStatus==='approved' || currentApprovalStatus==='declined';
  $('#approvalBinding').textContent=source&&destination ? `Approve SHA-256 ${result.digest} · s3://${source.bucket}/${source.prefix} (${source.owner}, ${source.region}) → s3://${destination.bucket} (${destination.owner}, ${destination.region})` : '';
  $('#approvalStatus').textContent=currentApprovalStatus==='approved' ? `Approved · ${result.digest}` : '';
}
function appendManifestItems(items) {
  for(const item of items) {
    const li=document.createElement('li');
    li.textContent=`${item.originalPath} → ${item.destinationKey ?? item.operation} · ${item.operation} · source ${item.source?.key ?? item.sourceObjectId} · ${item.rationale ?? item.disposition ?? ''} · evidence ${JSON.stringify(item.evidence ?? [])}${item.unresolvedReason ? ' · unresolved: '+item.unresolvedReason : ''}`;
    $('#manifestItems').append(li);
  }
}
async function restoreManifest(m, force=false) {
  if(restoringManifest || m.recheck || !m.manifest?.digest || (!force && currentManifestDigest===m.manifest.digest)) return;
  restoringManifest=true;
  try { renderManifest(await (await request('/manifest',{revision})).json()); }
  catch { $('#manifestStatus').textContent='Saved manifest review is unavailable until source and planning evidence are current.'; }
  finally { restoringManifest=false; }
}
$('#manifestMore').addEventListener('click',async()=>{
  try {const result=await (await request('/manifest-page',{revision,digest:currentManifestDigest,page:++manifestPageNumber})).json();
    appendManifestItems(result.items);
    $('#manifestMore').hidden=!result.more;
  } catch {$('#manifestStatus').textContent='Manifest changed or review evidence is unavailable. Regenerate the manifest.';$('#manifestMore').hidden=true;}
});
$('#approveManifest').addEventListener('click',async()=>{
  $('#approveManifest').disabled=true;
  try {
    const result=await (await request('/approve',{revision,digest:currentManifestDigest})).json();
    currentApprovalStatus='approved';
    $('#migrationApproval').hidden=true;
    $('#manifestStatus').textContent=`Manifest approved · record ${result.approval.id} · SHA-256 ${result.approval.manifestDigest}`;
    if(result.mission) showMission(result.mission);
  } catch { $('#approvalStatus').textContent='Approval was rejected because the manifest, plan, scope or source evidence changed. Review the current mission.'; }
  finally { $('#approveManifest').disabled=false; }
});
$('#declineManifest').addEventListener('click',async()=>{
  $('#declineManifest').disabled=true;
  try {
    await request('/decline',{revision,digest:currentManifestDigest});
    currentApprovalStatus='declined';
    $('#migrationApproval').hidden=true;
    $('#approvalStatus').textContent='No approval recorded. The manifest remains unapproved.';
  } catch { $('#approvalStatus').textContent='Could not record the decision. Refresh the current manifest and try again.'; }
  finally { $('#declineManifest').disabled=false; }
});
function showMigration(result) {
  const row = $('#migrationExecution');
  const value = result?.status ?? 'not_started';
  row.hidden = currentApprovalStatus !== 'approved' && value === 'not_started';
  const labels = {
    not_started:'Approved and ready. Start the deterministic migration when you are ready.',
    running:'Migration is running. Progress is checkpointed after each manifest operation.',
    interrupted:'The previous run stopped unexpectedly. Resume to inspect uncertain writes and continue safely.',
    paused:'Migration is paused. Resume to continue from the saved operation journal.',
    cancelled:'Migration was cancelled. Resume to continue from the saved operation journal.',
    partial:'Migration is incomplete. Review the counts and resume after the cause is resolved.',
    blocked:'Migration is blocked. Check the configured destination executor role and saved approval.',
    ready_for_verification:'All approved operations have execution checkpoints. SPEC-012 verification is still required.',
  };
  $('#migrationStatus').textContent = result?.executorConfigured === false && value === 'not_started'
    ? 'Approved and ready, but DESTINATION_EXECUTOR_ROLE_ARN is not configured. Add the separate role setting before execution.'
    : labels[value] ?? 'Migration state: ' + value.replaceAll('_',' ');
  if(value==='blocked'&&result?.result?.reason==='migration_transfer_limit')
    $('#migrationStatus').textContent='This manifest exceeds the 500 GB migration transfer limit. No migration operation was dispatched.';
  if(value==='blocked'&&result?.result?.reason==='migration_checkpoint_limit')
    $('#migrationStatus').textContent='The operation journal would exceed its safe size limit. No migration operation was dispatched.';
  const counts = result?.counts;
  $('#migrationCounts').textContent = counts ? `${number(counts.completed)} completed · ${gb(counts.completedBytes ?? 0)} of ${gb(counts.plannedBytes ?? 0)} planned destination bytes written and checked · ${number(counts.excluded)} excluded · ${number(counts.accounted)} accounted · ${number(counts.failed)} failed · ${number(counts.pending)} pending` : '';
  $('#startMigration').hidden = value === 'running' || value === 'ready_for_verification';
  $('#startMigration').disabled = result?.executorConfigured === false;
  $('#pauseMigration').hidden = value !== 'running';
  $('#cancelMigration').hidden = value !== 'running';
  if(result?.mission && ['reconcile','complete'].includes(result.mission.next)) {
    reconciliationPollToken++;
    refreshReconciliation(reconciliationPollToken);
  }
  if (value === 'running') {
    const token = migrationPollToken;
    setTimeout(() => refreshMigration(token), 1000);
  }
}
function showReconciliation(result) {
  const value=result?.status ?? 'not_started';
  $('#reconciliation').hidden=currentApprovalStatus!=='approved' || !['reconcile','complete'].includes(result?.mission?.next) &&
    !['running','interrupted','paused','cancelled','blocked','verified'].includes(value);
  const labels={
    not_started:'Migration operations are ready. Verify every destination object and exclusion before completion.',
    running:'Destination verification is running. Object hashes and progress are checkpointed.',
    interrupted:'The previous verification stopped unexpectedly. Resume to re-list and re-hash destination objects.',
    paused:'Verification is paused. Resume to continue safely.',
    cancelled:'Verification was cancelled. Resume to run the remaining checks.',
    blocked:'Verification found a mismatch or could not complete. Review the result, resolve the cause, then run again.',
    verified:'Destination integrity and manifest accounting are verified.',
    complete:'Destination integrity and manifest accounting are verified.',
  };
  $('#reconciliationStatus').textContent=result?.verifierConfigured===false && value==='not_started'
    ? 'The destination verification role is not configured.' : labels[value] ?? 'Verification state: '+value.replaceAll('_',' ');
  const c=result?.counts, r=result?.result;
  $('#reconciliationCounts').textContent=c ? `${number(c.verified??0)} objects verified · ${number(c.excluded??0)} exclusions checked · ${number(c.accounted??0)} containers or directories accounted · ${number(c.failed??0)} failed · ${number(c.pending??0)} pending` : '';
  if(r?.destinationObjectCount!==undefined) $('#reconciliationCounts').textContent+=` · ${number(r.destinationObjectCount)} destination objects · ${gb(r.destinationBytes??0)} destination bytes · content volume difference ${gb(Math.abs(r.contentVolumeDifference??0))}${(r.contentVolumeDifference??0)<0?' below':' above'} source physical bytes`;
  if(result?.mission?.next==='complete') {
    $('#stage').textContent='Verified complete';
    $('#nextAction').textContent='No further action required';
    $('#why').textContent='Integrity and accounting verified against the approved manifest '+(r?.digest??'');
    $('.actions').hidden=true;
  }
  $('#startReconciliation').hidden=value==='running';
  $('#startReconciliation').disabled=result?.verifierConfigured===false;
  $('#pauseReconciliation').hidden=value!=='running';
  $('#cancelReconciliation').hidden=value!=='running';
  if(value==='running') { const token=reconciliationPollToken; setTimeout(()=>refreshReconciliation(token),1000); }
}
async function refreshReconciliation(token=reconciliationPollToken) {
  if(token!==reconciliationPollToken||!revision)return;
  try { showReconciliation(await (await request('/reconciliation-status',{revision})).json()); }
  catch { $('#reconciliationStatus').textContent='Could not refresh verification progress. Reconnect and check the saved mission before resuming.'; }
}
$('#startReconciliation').addEventListener('click',async()=>{
  $('#startReconciliation').disabled=true;
  try { const result=await (await request('/reconciliation-start',{revision,digest:currentManifestDigest})).json();
    reconciliationPollToken++; showReconciliation(result); refreshReconciliation(reconciliationPollToken);
  } catch { $('#reconciliationStatus').textContent='Verification could not start. Check the current approval, execution journal and destination role permissions.'; }
  finally { $('#startReconciliation').disabled=false; }
});
for(const [id,path] of [['pauseReconciliation','/reconciliation-pause'],['cancelReconciliation','/reconciliation-cancel']])
  $('#'+id).addEventListener('click',async()=>{
    try { await request(path,{revision}); $('#reconciliationStatus').textContent=path.endsWith('pause')?'Pausing verification…':'Cancelling verification…'; }
    catch { $('#reconciliationStatus').textContent='Verification could not be stopped. Refresh its checkpoint before continuing.'; }
  });
async function refreshMigration(token = migrationPollToken) {
  if (token !== migrationPollToken || !revision) return;
  try { showMigration(await (await request('/migration-status',{revision})).json()); }
  catch { $('#migrationStatus').textContent='Could not refresh migration progress. Reconnect and check the saved mission before resuming.'; }
}
$('#startMigration').addEventListener('click',async()=>{
  $('#startMigration').disabled=true;
  try {
    const result=await (await request('/migration-start',{revision,digest:currentManifestDigest})).json();
    migrationPollToken++;
    showMigration(result);
    refreshMigration(migrationPollToken);
  } catch { $('#migrationStatus').textContent='Execution could not start. Check current approval, source evidence and destination role configuration.'; }
  finally { $('#startMigration').disabled=false; }
});
for (const [id,path] of [['pauseMigration','/migration-pause'],['cancelMigration','/migration-cancel']])
  $('#' + id).addEventListener('click',async()=>{
    try { await request(path,{revision}); $('#migrationStatus').textContent=path.endsWith('pause')?'Pausing after the current in-flight operation…':'Cancelling after the current in-flight operation…'; }
    catch { $('#migrationStatus').textContent='The migration could not be stopped. Refresh its checkpoint before continuing.'; }
  });
$('#savePlan').addEventListener('click', async () => {
  const updates = Array.from(document.querySelectorAll('.planPath')).map(path => ({id:path.dataset.id,destinationPath:path.value,
    disposition:document.querySelector(`.planDisposition[data-id="${path.dataset.id}"]`).value}));
  try { const result=await (await request('/plan',{revision,updates})).json(); for(const update of updates) planEdits.delete(update.id); showPlanResult(result); $('#suggestionStatus').textContent='Saved changes for these occurrences.'; }
  catch { $('#planningStatus').textContent='Planning changes were rejected. Check destination paths and evidence-supported exclusions.'; }
});
const number = value => value.toLocaleString('en-US', { maximumFractionDigits: 6 });
const gb = bytes => bytes > 0 && bytes < 1000 ? '<0.000001 GB' : number(bytes / 1e9) + ' GB';
let limits;
const usd = value => value > 0 && value < .000001 ? 'under US$0.000001' : 'US$' + number(value);
function showSpend(spend) {
  if (!spend) return;
  $('#spend').textContent = 'AWS ' + usd(spend.aws / 1e9) + ' / ' + usd(limits.awsBudget) +
    ' · AI ' + usd(spend.model / 1e9) + ' / ' + usd(limits.modelBudget);
  $('#attempts').textContent = number(spend.attempts) + ' AWS attempts · ' + gb(spend.downloads) +
    ' downloaded or reserved · ' + number(spend.calls) + (spend.calls === 1 ? ' model request' : ' model requests');
}
function showGlobal(m) {
  const g = m.global;
  $('#comparison').hidden = !g;
  if (!g) return;
  $('#savings').textContent = number(g.sets) + ' verified matching sets · ' + number(g.copies) +
    ' extra copies · ' + gb(g.savings) + ' potential logical savings';
  const gaps = Object.entries(g.issues).map(([name, n]) => name.replaceAll('_', ' ') + ' (' + number(n) + ')');
  if (g.overlapLimit) gaps.push('folder comparison limit');
  $('#coverageGlobal').textContent = (m.recheck ? 'Saved results awaiting source check. ' : '') +
    number(g.files) + ' known files · ' + gb(g.bytes) + ' uncompressed · ' + number(g.unmatched) +
    ' without a verified match. ' + number(g.differentPaths) + ' sets span different paths and ' +
    number(g.differentDates) + ' have different timestamp records. Stored S3 volume is ' + gb(m.bytes) + '. ' +
    (g.incomplete ? 'Incomplete coverage. ' + gaps.join(', ') : 'All known same-size candidates checked.');
  $('#overlap').textContent = g.incomplete ? 'Shared files are shown below. Full overlap remains uncertain.' :
    number(g.full) + ' folder or archive pairs with identical file contents · ' + number(g.partial) + ' with partial overlap.';
  const box = $('#matchExamples');
  box.replaceChildren();
  function line(text) {
    const p = document.createElement('p');
    p.textContent = text;
    box.append(p);
  }
  for (const row of m.matches.examples) line(number(row.count) + ' copies of ' + gb(row.size) + ' · ' + row.paths.join(' ↔ '));
  for (const row of m.matches.treeExamples) line(row.left + ' ↔ ' + row.right + ' · ' + row.shared +
    ' shared · ' + row.leftOther + ' and ' + row.rightOther + ' other files respectively');
  if (!box.childElementCount) line('No verified matches to show.');
}
function showInventory(m) {
  const labels = { zip: 'ZIP archives', archive: 'Other archives', package: 'Packaged documents',
    image: 'Images', video: 'Videos', audio: 'Audio', other: 'Other recognised files',
    unknown: 'Unknown type', marker: 'Folder markers' };
  showGlobal(m);
  const f = m.formats;
  const extra = (m.types?.archive?.count ?? 0) + (m.zip?.issues?.unsupported_archive ?? 0);
  const failedArchives = Object.entries(f?.issues ?? {});
  const canRetry = failedArchives.length > 0 && !m.recheck &&
    ['verify', 'blocked', 'manifest', 'manifest_blocked', 'approval', 'approved'].includes(m.next);
  $('#archiveGap').hidden = !canRetry;
  if (canRetry) $('#archiveGap').textContent = 'Unresolved archives · ' +
    failedArchives.map(([reason,n]) => number(n) + ' × ' + archiveIssue(reason)).join(' · ') +
    ' Retrying reads only failed archives and may incur AWS charges. Saved hashes are kept.';
  $('#formats').hidden = m.next !== 'formats' && !canRetry;
  $('#formats').dataset.done = f?.done ?? 0;
  if (check?.formats && extra) {
    check.completed = (f?.done ?? 0) - check.initial;
    check.remaining = extra - (f?.done ?? 0);
    $('#meter').max = extra;
    $('#meter').value = f?.done ?? 0;
    $('#volumeRead').textContent = number(f?.files ?? 0) + ' files read so far';
  }
  $('#formats').textContent = canRetry ? 'Retry failed archives' : f || m.task === 'formats' ? 'Resume archive inspection' : 'Inspect remaining archives';
  $('#extraResults').hidden = !f;
  if (f) $('#extraCounts').textContent = number(f.done) + ' of ' + number(extra) + ' checked · ' +
    number(f.files) + ' files · ' + gb(f.bytes) + ' expanded. ' +
    Object.entries(f.types).map(([k,n]) => labels[k] + ' ' + number(n)).join(' · ') +
    Object.entries(f.issues).map(([k,n]) => ' · Unresolved ' + k.replaceAll('_',' ') + ' (' + n + ')').join('');
  if (m.next === 'formats') {
    $('#why').textContent = number(extra - (f?.done ?? 0)) + ' remaining (including nested archives). ' +
      'Read and hash their contents locally. Saved ZIP directories are reused. AWS charges may apply.';
  }
  const z = m.zip;
  const candidates = m.types?.zip?.count ?? 0;
  $('#archives').hidden = m.next !== 'archives';
  $('#archives').dataset.done = z?.done ?? 0;
  $('#archives').textContent = z || m.task === 'archives' ? 'Resume ZIP inspection' : 'Inspect ZIP contents';
  $('#zipResults').hidden = !z || Boolean(m.stale);
  if (z) {
    $('#zipCounts').textContent = (m.recheck ? 'Saved results · awaiting source recheck · ' : '') + number(z.done) + ' of ' + number(candidates) + ' ZIP candidates checked · ' +
      number(z.files) + ' files listed · ' + gb(z.bytes) + ' declared uncompressed';
    $('#zipMedia').textContent = Object.entries(z.types).map(([type, count]) => labels[type] + ' ' + number(count))
      .concat(number(z.folders) + ' directory entries', number(z.nested) + ' nested ZIP candidates').join(' · ');
    const remainingIssues = { ...z.issues };
    if (f?.done === extra) delete remainingIssues.unsupported_archive;
    $('#zipGaps').textContent = (Object.keys(remainingIssues).length ? 'ZIP inspection gaps · ' +
      Object.entries(remainingIssues).map(([reason, count]) => reason.replaceAll('_', ' ') + ' (' + count + ')').join(', ') + '. ' : '') +
      'Names and sizes come from directories. Additional archive results are shown separately.';
  }
  $('#breakdown').hidden = m.stale || !m.count;
  $('#basis').textContent = (m.complete ? 'Saved listing' : 'Partial listing') +
    (m.recheck ? ' · awaiting source recheck' : '') + ' · all saved pages';
  $('#types').replaceChildren();
  if (m.stale) {
    $('#findings').textContent = 'Inventory out of date. Rescan before using these findings.';
    return;
  }
  for (const [type, row] of Object.entries(m.types ?? {}).sort((a, b) => b[1].bytes - a[1].bytes)) {
    const tr = $('#types').insertRow();
    const name = document.createElement('th');
    name.scope = 'row';
    name.textContent = labels[type];
    tr.append(name);
    tr.insertCell().textContent = number(row.count);
    tr.insertCell().textContent = gb(row.bytes);
  }
  const archiveBytes = (m.types?.zip?.bytes ?? 0) + (m.types?.archive?.bytes ?? 0);
  const gap = number(m.archives) + ' possible archives (' + gb(archiveBytes) + '). ';
  $('#findings').textContent = gap + number(m.empty) + ' empty files. ' +
    (m.archives ? 'See archive coverage separately.' : '');
  if (m.next === 'archives') {
    $('#why').textContent = (z?.done ?? 0) + ' of ' + number(candidates) + ' ZIP candidates checked. ' +
      'Read directories and nested ZIPs to count files inside. S3 requests and downloads may cost money. No AI required.';
    if (check?.archives) {
      check.completed = (z?.done ?? 0) - check.initial;
      check.remaining = candidates - (z?.done ?? 0);
      $('#meter').max = candidates;
      $('#meter').value = z?.done ?? 0;
      $('#meter').setAttribute('aria-label', 'ZIP candidates checked');
      $('#volumeRead').textContent = number(z?.files ?? 0) + ' files listed so far';
    }
  }
  if (m.next === 'verify') {
    $('#why').textContent = (z ? number(z.files) + ' files listed inside ZIPs. ' : m.archives ? gap : '') +
      'Compare same-size files across folders and archives using SHA-256. AWS downloads may cost money. You can pause and resume.';
  }
}
function showMission(m) {
  $('#mission').hidden = !m;
  if (!m) return;
  if (!m.planning && planResult) {
    planResult=null; planEdits.clear(); currentManifestDigest=null;
    $('#planningStatus').textContent='The saved plan was invalidated because its supporting evidence changed. Review the current evidence and rebuild the plan.';
    $('#planningBlockers').replaceChildren(); $('#planningItems').replaceChildren();
    $('#planPageStatus').textContent=''; $('#planPagePrevious').hidden=true; $('#planPageNext').hidden=true;
    $('#savePlan').hidden=true; $('#suggestPlan').hidden=true; $('#planningSuggestion').hidden=true;
    $('#createManifest').hidden=true; $('#manifestStatus').textContent='The previous manifest is no longer current.';
    $('#manifestItems').replaceChildren(); $('#manifestMore').hidden=true; $('#migrationApproval').hidden=true;
  }
  if(m.planning) showPlanResult({ ...m.planning, items:Object.entries(m.planning.items ?? {}).map(([id,item])=>({id,...item})) });
  currentApprovalStatus=m.approval?.status ?? null;
  if (currentApprovalStatus === 'approved' || m.migration) {
    migrationPollToken++;
    refreshMigration(migrationPollToken);
  } else { migrationPollToken++; $('#migrationExecution').hidden=true; }
  if(currentApprovalStatus==='approved' && (m.migration || m.reconciliation)) {
    reconciliationPollToken++;
    refreshReconciliation(reconciliationPollToken);
  } else { reconciliationPollToken++; $('#reconciliation').hidden=true; }
  showSpend(m.spend);
  if (m.destination) {
    $('#guide').hidden = false;
    $('#goal').textContent = 'Goal · Organise retained files in s3://' + m.destination + ' and verify the migration.';
    const stages = {
      scan: ['1 · Discover', m.pages ? 'Resume your scan' : 'Start with a scan', 'List source metadata to measure the scope. No AI or file downloads are needed. AWS listing charges may apply.'],
      assess: ['2 · Assess', 'Review the scan with AI', 'Start assessment to examine the saved inventory for risks and gaps. Selected names and metadata go to the provider. No file contents are downloaded.'],
      archives: ['3 · Investigate', 'Inspect ZIP contents', ''],
      formats: ['3 · Investigate', 'Inspect remaining archives', ''],
      classify: ['5 · Classify', 'Classify files', 'Check ' + number(m.global?.files ?? 0) + ' known files for system caches and uncertain items. No AI, downloads or archive retries. ' +
        (m.global?.incomplete ? 'Coverage remains incomplete. ' : '') + (m.recheck ? 'AWS listing charges may apply during validation.' : '')],
      verify: ['4 · Compare', 'Find duplicates across all files', ''],
      complete: ['Verified complete', 'No further action required', 'Integrity and accounting verified against the approved manifest ' + (m.reconciliation?.digest ?? '')],
      manifest: ['6 · Manifest', 'Review the deterministic manifest', 'The plan is complete. Generate and review its immutable, read-only manifest, including unresolved items, before the separate approval step.'],
      approval: ['7 · Approval', 'Review and approve the manifest', 'Review the exact manifest, digest and source and destination scope. Approval records permission for SPEC-011 only. No migration will run here.'],
      approved: ['7 · Approved', 'Manifest approved for SPEC-011', 'The approved manifest is ready for deterministic execution. Review migration status below; the run does not verify completion.'],
      approval_recheck: ['6 · Validate source', 'Recheck the saved source before approval', 'Approval is unavailable until saved source evidence has been checked again. AWS listing charges may apply.'],
      manifest_blocked: ['6 · Manifest review', 'Resolve manifest blockers', 'The manifest is saved for review. Unresolved occurrences block approval. Resolve them in the plan and generate a new manifest.'],
      reconcile: ['Verify', 'Reconciliation required', 'Verify retained files and exclusions before completing the migration.'],
      blocked: ['5 · Review', 'Planning is blocked', 'Review the findings below. Planning is not yet available. No files have been excluded or moved.'],
    };
    const pendingRecheck=m.recheck && !m.stale;
    const [stage, title, reason] = pendingRecheck ? stages.approval_recheck : stages[m.next] ?? stages.blocked;
    showClassification(m);
    $('#stage').textContent = stage;
    $('#nextAction').textContent = title;
    $('#why').textContent = reason;
    $('.actions').hidden = m.next === 'complete';
    $('#assess').hidden = m.next !== 'assess';
    $('#ask').hidden = $('#reset').hidden = !m.assessment;
    $('#interpretation').hidden = !m.assessment;
    $('#assessment').textContent = m.assessment ?? '';
    $('#recheck').hidden=!pendingRecheck;
    if(m.manifest?.digest && !pendingRecheck && !m.stale) restoreManifest(m,m.next==='manifest');
    else $('#migrationApproval').hidden=true;

    if (!$('.actions').closest('#guide')) $('#guide').append($('.actions'), $('#verification'), $('#comparisonCounts'), $('#archiveGap'), $('#jobNotice'));
  }
  showInventory(m);
  showCounts(m.comparison);
  $('#inventory').textContent = (m.complete ? 'Listed ' : 'Saved so far · ') + number(m.count) +
    ' objects · ' + gb(m.bytes) + ' · ' + number(m.pages) + ' pages';
  $('#snapshot').textContent = m.pages ? 'Scan started ' + new Date(m.started).toLocaleString() +
    '. Rescan after source changes.' : 'Start a metadata scan. No model access required.';
  $('#checks').hidden = Boolean(m.destination);
  $('#checks').textContent = m.offset + ' of ' + m.pages + ' pages checked for duplicates · ' +
    m.verified + ' matching sets · ' + m.skipped + ' unverified reads';
  if (m.stale) {
    $('#nextAction').textContent = 'Rescan required';
    $('#why').textContent = 'The source changed. Previous findings cannot be used.';
  }
  if (m.recheck) $('#snapshot').textContent += ' Saved pages will be checked against S3 before reuse. Listing charges may apply.';
  $('#scan').hidden = m.complete || Boolean(m.stale);
  $('#scan').textContent = m.pages ? 'Resume scan' : 'Start scan';
  $('#rescan').hidden = !m.pages;
  $('#rescan').classList.toggle('required', Boolean(m.stale));
  $('#verify').hidden = m.destination ? m.next !== 'verify' && !m.global?.unknown : !m.complete || m.offset === m.pages;
  $('#verify').textContent = m.global?.unknown ? 'Retry failed files' : m.destination ? (m.task === 'verify' || m.comparison ? 'Resume global comparison' : 'Find duplicates across all files') : m.offset || m.nextGroup || m.task === 'verify' ? 'Resume whole-object comparison' : 'Compare whole objects';
}

function showUsage(u = {}) {
  const rows = $('#usage');
  rows.replaceChildren();
  function row(label, used, limit, format = number) {
    const name = document.createElement('dt');
    const value = document.createElement('dd');
    name.textContent = label;
    value.textContent = (used == null ? '' : format(used) + ' / ') + format(limit);
    rows.append(name, value);
  }
  row('S3 downloads', u.downloadedBytes ?? 0, u.downloadLimit ?? limits.maxDownloadBytes, gb);
  row('Total transfer', u.transferReserved ?? 0, u.transferLimit ?? limits.transferBytes, gb);
  row('AWS requests', u.s3Requests ?? 0, limits.maxS3Requests);
  row('Model calls', u.modelCalls ?? 0, limits.maxModelCalls);
  row('Tool calls', u.tools ?? 0, limits.maxToolCalls);
  row('Input tokens', u.inputReserved ?? 0, limits.maxInputTokens);
  row('Output tokens', u.outputReserved ?? 0, limits.maxOutputTokens);
  row('Time in seconds', (u.executionMs ?? 0) / 1000, limits.executionMs / 1000);
  row('Seconds per AI turn', null, limits.turnMs / 1000);
  row('Calls per AI turn', null, limits.turnModelCalls);
  row('Tools per AI turn', null, limits.turnTools);
  row('Request timeout in seconds', null, limits.requestMs / 1000);
  row('Saved inventory capacity', null, limits.inventoryDiskBytes, gb);
  row('Objects per analysis batch', null, limits.maxObjects);
  row('Folder entries', null, limits.folderEntries);
  row('Characters per tool result', null, limits.maxToolResultChars);
  row('Output tokens per call', null, limits.maxOutputTokensPerCall);
  row('Inventory metadata', null, limits.metadataBytes, gb);
  row('Model request', null, limits.contextBytes, gb);
  row('AI response safety limit', null, limits.responseBytes, gb);
  row('Temporary storage', null, limits.stateBytes, gb);
}

function describeApproval(q) {
  const cost = q.usd < 0.01 ? 'under US$0.01' : 'US$' + q.usd.toFixed(2);
  const model = q.kind === 'model';
  const download = !q.kind;
  $('#approvalTitle').textContent = download ? 'Allow an additional S3 download?' : 'Approve one more ' + (model ? 'AI request?' : 'S3 listing?');
  $('#allow').textContent = download ? 'Allow one read' : 'Allow one request';
  $('#consequence').textContent = download ?
    'Declining skips further over-budget reads in this operation. Some files may remain unverified.' :
    'Declining stops this operation. No additional request will be sent.';
  if (!download) {
    $('#quote').textContent = 'Estimated cost for one request — ' + usd(q.usd);
    $('#volume').textContent = model ? number(q.input) + ' reserved input tokens and ' + number(q.output) + ' output tokens.' : 'One page in ' + q.region + '.';
    $('#rates').textContent = model ? 'USD per million tokens — input $' + q.inputRate + ', output $' + q.outputRate : 'US$' + q.listRate + ' per 1,000 LIST requests.';
  } else {
    $('#quote').textContent = 'Estimated AWS cost for one read in ' + q.region + ' — ' + cost;
    $('#volume').textContent = 'This read needs ' + gb(q.size) +
    '. Projected downloads ' + gb(q.projected) + ' (current threshold ' + gb(q.downloadLimit) +
    ').' + (q.increase ? ' Total transfer threshold rises from ' + gb(q.transferLimit) + ' to ' + gb(q.transferLimit + q.increase) + '.' : '');
    $('#rates').textContent = 'Assumed USD rates per GB — $' + q.rates.egress + ' internet transfer and $' +
    q.rates.retrieval + ' retrieval, plus one GET at $' + q.rates.gets +
    ' per 1,000. Actual charges vary by region, tier and allowances. Excludes tax and AI costs.';
  }
  $('#volume').textContent += ' Estimated total ' + usd(q.total) + ' against a budget of ' + usd(q.budget) + '.';
}

function showApproval(q) {
  const panel = $('#approval');
  panel.hidden = false;
  describeApproval(q);
  for (const button of panel.querySelectorAll('button')) {
    button.disabled = false;
    button.onclick = async () => {
      panel.hidden = true;
      try { await request('/download-decision', { revision, id: q.id, allow: button.id === 'allow' }); }
      catch {
        if (panel.hidden && $('#question').disabled) panel.hidden = false;
        status('Could not confirm the decision. Check the session before retrying.');
      }
    };
  }
  status('Waiting for your decision. The session timer continues.');
  panel.scrollIntoView({ block: 'nearest' });
  $('#decline').focus({ preventScroll: true });
}

function busy(value) {
  for (const field of document.querySelectorAll('button,input')) field.disabled = value || (stopped && (field.form?.id === 'ask' || field.id === 'assess'));
}
function showReadiness({ warning, retried }) {
  stopped = Boolean(warning);
  $('#readiness').hidden = !warning;
  if (!warning) return;
  $('#readiness h2').textContent = warning.title;
  $('#impact').textContent = warning.impact;
  $('#remedy').textContent = warning.action;
  $('#readiness a').href = warning.billing;
  $('#retry').hidden = retried;
  $('#retryHelp').textContent = retried ? 'After resolving the issue, restart npm run web.' :
    'After resolving the issue, retry once. This synthetic request may incur API charges.';
}
$('#retry').onclick = async () => {
  busy(true);
  status('Checking API access…');
  try {
    showReadiness(await (await request('/retry', { revision })).json());
    status(stopped ? '' : 'Model access confirmed.');
  } catch { status('Could not retry. Restart npm run web.'); }
  finally { busy(false); }
};
let nextPage;
function showBatch({ start, end, pages }) {
  nextPage = end;
  $('#batch').hidden = !start && (!end || end === pages);
  $('#next').hidden = !end || end >= pages;
  $('#first').hidden = !start;
  $('#coverage').textContent = 'Chat covers inventory pages ' + (start + 1) +
    (end ? '–' + end : ' onwards') + ' of ' + pages + '. Switching batches starts a fresh chat.';
}
$('#first').onclick = () => reset(0);
$('#next').onclick = () => reset(nextPage);
async function reset(page) {
  busy(true);
  try {
    const info = await (await (typeof page === 'number' ? request('/batch', { revision, page }) : request('/new', {}))).json();
    revision = info.revision;
    provider = info.provider === 'openai' ? 'OpenAI' : info.provider === 'anthropic' ? 'Anthropic' : 'Model provider';
    showReadiness(info);
    $('#scope').textContent = info.scope;
    $('#privacy').textContent = info.provider + ' may receive your messages, relevant conversation, names, paths and investigation metadata. File contents stay local. Keep secrets out of questions.';
    $('article').replaceChildren();
    limits = info.limits;
    showUsage();
    showMission(info.mission);
    showBatch({ start: info.firstPage, pages: info.mission?.pages });
    $('#question').value = '';
    $('#login').hidden = true;
    $('section').hidden = false;
    status('');
  } catch { status('Connection failed. Check the code or restart the local application.'); }
  finally { busy(false); }
}
$('#login').onsubmit = event => {
  event.preventDefault();
  code = $('#code').value;
  $('#code').value = '';
  reset();
};
$('#reset').onclick = reset;
function message(label, text, tag = 'p') {
  const box = document.createElement(tag === 'pre' ? 'details' : 'div');
  const title = document.createElement(tag === 'pre' ? 'summary' : 'strong');
  title.textContent = label;
  const body = document.createElement(tag);
  body.textContent = text;
  box.append(title, body);
  $('article').append(box);
  box.scrollIntoView({ block: 'nearest' });
}
function providerWarning(reason) {
  const billing = 'Check the API credit balance and spending limits for the organization that owns your key.' +
    (provider === 'OpenAI' ? ' ChatGPT billing is separate from OpenAI API billing.' : '');
  switch (reason) {
    case 'provider_quota_exhausted':
      return ['API quota exhausted', billing];
    case 'provider_credit_balance_exhausted':
      return ['API credits exhausted', billing];
    case 'provider_billing_limit':
      return ['API spending limit reached', billing];
    case 'provider_rate_or_quota_limit':
      return ['API request limited', 'The provider did not distinguish a temporary rate limit from a quota issue. Wait before retrying. ' + billing];
    case 'provider_timeout':
      return ['API request timed out', 'Check connectivity and try a new conversation.'];
    case 'provider_rate_limit':
      return ['Temporary API rate limit', 'Wait for the request limit to reset before retrying.'];
    case 'provider_access_denied':
      return ['API access denied', 'Check the API key and model permissions. Restart the app after changing settings.'];
    case 'provider_model_unavailable':
      return ['Model unavailable', 'Check MODEL_ID and model access for your API project. Restart the app after changing settings.'];
    case 'provider_output_token_limit':
      return ['Response length limit reached', 'Ask for a shorter answer or split the question into smaller parts.'];
    case 'provider_server_error':
    case 'provider_unavailable':
      return ['API service error', 'Wait for the provider to recover before retrying.'];
  }
}

function display({ counts, retry, verification, readiness, batch, mission, planning, approval, progress, warning, reason, evidence, reply, usage }) {
  if (readiness) showReadiness(readiness);
  if (counts) showCounts(counts);
  if (retry) {
    const text = (retry.reason === 'aws_request_timeout' ? 'S3 timed out' : 'S3 read interrupted') +
      ' · Retrying automatically · Attempt ' + retry.attempt + ' of 3';
    if (check) $('#activity').textContent = text;
    else status(text);
  }
  if (check && verification) showVerification(verification);
  if (progress && !check) status(progress);
  if (progress && check && !check.batch) $('#activity').textContent = progress;
  if (warning) {
    if (check?.formats || check?.verify || (check && reason === 'aws_request_timeout')) {
      const notice = $('#jobNotice');
      notice.hidden = false;
      notice.textContent = ({
        aws_request_timeout: 'S3 did not respond after retries. Completed work is saved. Resume when the connection is stable.',
        archive_decoder_unavailable: 'Archive inspection needs Python 3.9+ and libarchive. Check the local installation before retrying.',
        archive_decoder_failed_or_limit: 'The archive decoder stopped. Check the local decoder and archive limits before retrying. Another read may incur charges.',
        paused: 'Paused. Completed checks are saved. Resume when ready.',
        cancelled: 'Cancelled. Completed checks are saved.',
        logical_inventory_limit: 'The logical inventory exceeds the comparison capacity. Global results are incomplete.',
      })[reason] ?? warning;
    }
    const help = providerWarning(reason);
    if (reason === 'cancelled' && $('#pause').hidden) stopped = true;
    const sizeIssue = {
      model_request_payload_limit: 'The conversation and tool evidence exceeded the request limit. This request was stopped before dispatch.',
      model_response_payload_limit: 'The AI response exceeded the 16 MiB safety limit. The incomplete reply was discarded.',
      model_error_payload_limit: 'The provider returned an oversized error. Its contents were discarded.',
    }[reason];
    if (sizeIssue) {
      const assessing = !$('#assess').hidden;
      if (!assessing) stopped = true;
      message(assessing ? 'Assessment incomplete' : 'AI conversation stopped', sizeIssue +
        (assessing ? ' Your scan is saved. Select Start assessment to retry.' :
          ' Select New conversation and ask a narrower question.') + ' Another request may incur charges.');
    } else if (help) {
      stopped = true;
      message(provider + ' — ' + help[0], 'The model could not answer. ' + help[1] +
        (readiness ? '\nResolve the issue and retry API access above.' : '\nOnce resolved, select New conversation and ask again.'));
    } else if (reason === 'paused' || reason === 'cancelled') {
      message(reason === 'paused' ? 'Paused' : 'Cancelled', 'Completed checkpoints are saved. Interrupted work remains incomplete.');
    } else if (reason !== 'aws_request_timeout' || !check) message('Unknown or incomplete', warning);
  }
  if (evidence) message(evidence.label + ' · ' + evidence.tool, JSON.stringify(evidence.result, null, 2), 'pre');
  if(planning) { showPlanResult({ ...planning, items:Object.entries(planning.items).map(([id,item])=>({id,...item})) }); $('#suggestionStatus').textContent='Agent suggestions are saved with the current plan.'; }
  if (reply) message('Agent interpretation · check against tool evidence', reply);
  if (approval) showApproval(approval);
  if (mission) showMission(mission);
  if (batch) showBatch(batch);
  if (usage) { showUsage(usage); showSpend(usage.spend); }
}
for (const action of ['pause', 'cancel']) {
  $('#' + action).onclick = async () => {
    try {
      await request('/' + action, { revision });
      status(action === 'pause' ? 'Paused. Resume from saved progress.' : 'Cancelled. Completed evidence was retained.');
    } catch { status('Operation already stopped or disconnected.'); }
  };
}
for (const action of ['scan', 'assess', 'archives', 'formats', 'verify', 'classify', 'rescan', 'recheck']) {
  $('#' + action).onclick = () => {
    if (action === 'rescan' && !confirm('Replace saved inventory and verification progress? Spending totals will be retained.')) return;
    run(action);
  };
}
$('#ask').onsubmit = event => {
  event.preventDefault();
  const question = $('#question').value.trim();
  if (question) run('ask', question);
};
async function run(action, question, page) {
  busy(true);
  $('#controls').hidden = false;
  $('#jobNotice').hidden = true;
  const planningAction=action==='plan-suggest';
  if (action !== 'ask' && !planningAction) {
    check = { initial: Number($(action === 'formats' ? '#formats' : '#archives').dataset.done),
      formats: action === 'formats', archives: action === 'archives', verify: action === 'verify',
      started: performance.now(), timer: setInterval(tick, 1000) };
    $('#verification').hidden = false;
    $('#activity').textContent = check.verify ? 'Preparing duplicate checks…' : 'Starting…';
    $('#volumeRead').textContent = '';
    $('#meter').removeAttribute('value');
    $('#meter').setAttribute('aria-label', check.archives ? 'ZIP candidates checked' : 'Job progress');
    tick();
    $('#verification').scrollIntoView({ block: 'nearest' });
  }
  $('#pause').hidden = action === 'ask' || action === 'assess' || planningAction;
  $('#pause').disabled = $('#cancel').disabled = false;
  $('#cancel').textContent = action === 'ask' || planningAction ? 'Cancel and end chat' : 'Cancel';
  try {
    const rules = action === 'classify' ? Array.from(document.querySelectorAll('#rules input:checked'), el => el.value) : undefined;
    const response = await request('/' + action, { revision, question, rules, ...(planningAction && { page }) });
    if (question) message('You', question);
    else { $('article').replaceChildren(); $('#batch').hidden = true; }
    $('#question').value = '';
    let pending = '', finished = false;
    for await (const part of response.body.pipeThrough(new TextDecoderStream())) {
      const lines = (pending + part).split('\n');
      pending = lines.pop();
      for (const line of lines) {
        const data = JSON.parse(line);
        display(data);
        finished = data.usage || data.warning;
      }
    }
    status(finished ? '' : 'Response interrupted. Results incomplete.');
  } catch { status('Question rejected or disconnected. Check for sensitive text or start a new conversation.'); }
  finally {
    if (check) {
      clearInterval(check.timer);
      check = undefined;
      $('#verification').hidden = true;
    }
    $('#controls').hidden = $('#approval').hidden = true;
    busy(false);
    if (action === 'ask' || planningAction) (stopped ? $('#reset') : $('#suggestPlan')).focus({ preventScroll: true });
    else $('#guide').scrollIntoView({ block: 'nearest' });
  }
};

function showClassification(m) {
  const result = m.classification;
  $('#classify').hidden = $('#rules').hidden = Boolean(m.stale) || (m.next !== 'classify' && !result);
  $('#classify').textContent = result ? 'Reclassify files' : 'Classify files';
  for (const input of document.querySelectorAll('#rules input')) input.checked = !result || result.rules.includes(input.value);
  $('#classification').hidden = !result;
  $('#evidence').replaceChildren();
  if (!result) return;
  const labels = { review: 'Needs review', system: 'Likely system files', protected: 'Protected metadata', other: 'Other files' };
  $('#coverage').textContent = (m.recheck ? 'Saved results awaiting source check. ' : '') +
    (result.unresolvedRar ? 'Unresolved RAR archives · ' + number(result.unresolvedRar) + '. Contents unknown. ' : '') +
    (result.incomplete ? 'Partial coverage. ' : '') + number(m.global.files) + ' known files checked. Logical sizes include duplicates. Nothing is excluded.';
  $('#categories').replaceChildren();
  for (const [key, label] of Object.entries(labels)) {
    const { count, bytes, archived } = result.totals[key];
    const row = document.createElement('p');
    row.textContent = label + ' · ' + number(count) + ' (' + number(archived) + ' in archives) · ' + gb(bytes) + ' ';
    if (key !== 'other' && count) {
      const button = document.createElement('button');
      button.textContent = key === 'review' ? 'Review uncertain files' : 'Show evidence';
      button.onclick = () => showEvidence(key, label, 0);
      row.append(button);
    }
    $('#categories').append(row);
  }
}

async function showEvidence(category, label, page) {
  const panel = $('#evidence');
  busy(true);
  try {
    const response = await request('/classification-page', { revision, category, page });
    const { items, more } = await response.json();
    panel.textContent = label + ' · Page ' + number(page + 1);
    const list = document.createElement('ol');
    list.start = page * 20 + 1;
    for (const item of items) {
      const entry = document.createElement('li');
      entry.textContent = item.path + (item.path.endsWith(item.name) ? '' : ' · ' + item.name) +
        ' · ' + gb(item.size) + ' · ' + item.reason +
        ' (Record ' + item.ref.filter(i => i !== null).map(i => i + 1).join('.') + ')';
      list.append(entry);
    }
    panel.append(list);
    for (const delta of [-1, 1]) {
      if (delta < 0 ? !page : !more) continue;
      const button = document.createElement('button');
      button.textContent = delta < 0 ? 'Previous page' : 'Next page';
      button.onclick = () => showEvidence(category, label, page + delta);
      panel.append(button);
    }
    panel.scrollIntoView({ block: 'start' });
  } catch {
    panel.textContent = 'Could not load saved evidence. Reconnect and try again.';
  } finally { busy(false); }
}
