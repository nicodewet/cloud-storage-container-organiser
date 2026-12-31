const $ = selector => document.querySelector(selector);
let code, revision, provider, stopped = false;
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
  let estimate = check.verify ? 'Estimating batch time…' : 'Time remaining unknown';
  if (!$('#approval').hidden) estimate = 'Waiting for your decision';
  else if (check.archives && check.completed && check.remaining) {
    const seconds = Math.ceil((now - check.started) / 1000 * check.remaining / check.completed);
    estimate = 'About ' + duration(seconds) + ' left if ZIPs take similar time';
  }
  else if (v) {
    const elapsed = (now - check.since) / 1000;
    if (v.read >= v.total) estimate = 'Finishing batch checks…';
    else if (now - check.updated > 15000) estimate = 'Waiting for data · time estimate unavailable';
    else if (elapsed >= 3 && v.read > 0) {
      const remaining = Math.ceil(elapsed * (v.total - v.read) / v.read);
      estimate = 'About ' + duration(remaining) + ' left in this batch at current speed';
    }
    if (v.end < v.pages) estimate += ' · Later batches not estimated';
  }
  $('#timing').textContent = duration((now - check.started) / 1000) + ' elapsed · ' + estimate;
}
function showVerification(v) {
  const meter = $('#meter');
  check.updated = performance.now();
  if (check.batch?.start !== v.start) check.since = check.updated;
  check.batch = v;
  $('#activity').textContent = 'Comparing files · Pages ' + v.start + '–' + v.end + ' of ' + v.pages +
    ' · Group ' + v.group + ' of ' + v.groups;
  meter.max = Math.max(1, v.total);
  meter.value = v.read;
  $('#volumeRead').textContent = gb(v.read) + ' of ' + gb(v.total) + ' read · ' +
    number(v.hashed) + ' of ' + number(v.files) + ' candidates hashed this run in this batch' +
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
function showInventory(m) {
  const labels = { zip: 'ZIP archives', archive: 'Other archives', package: 'Packaged documents',
    image: 'Images', video: 'Videos', audio: 'Audio', other: 'Other recognised files',
    unknown: 'Unknown type', marker: 'Folder markers' };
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
    $('#zipGaps').textContent = (z.incomplete ? 'Incomplete in ' + z.incomplete + ' ZIP candidates. ' +
      Object.entries(z.issues).map(([reason, count]) => reason.replaceAll('_', ' ') + ' (' + count + ')').join(', ') + '. ' : '') +
      'Names and sizes come from directories. File contents have not been compared.';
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
    (z ? number(m.archives - z.done) + ' archive candidates still unexamined.' : 'Archive contents remain unknown.');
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
      'This comparison downloads candidates and may cost money. It cannot find matching photos or videos inside archives. You can leave it paused.';
  }
}
function showMission(m) {
  $('#mission').hidden = !m;
  if (!m) return;
  showSpend(m.spend);
  if (m.destination) {
    $('#guide').hidden = false;
    $('#goal').textContent = 'Goal · Organise retained files in s3://' + m.destination + ' and verify the migration.';
    const stages = {
      scan: ['1 · Discover', m.pages ? 'Resume your scan' : 'Start with a scan', 'List source metadata to measure the scope. No AI or file downloads are needed. AWS listing charges may apply.'],
      assess: ['2 · Assess', 'Review the scan with AI', 'Start assessment to examine the saved inventory for risks and gaps. Selected names and metadata go to the provider. No file contents are downloaded.'],
      archives: ['3 · Investigate', 'Inspect ZIP contents', ''],
      verify: ['3 · Investigate', 'Compare whole S3 objects only', ''],
      complete: ['Verified complete', 'No further action required', 'Integrity and accounting verified against the approved manifest ' + (m.reconciliation?.digest ?? '')],
      reconcile: ['Verify', 'Reconciliation required', 'Verify retained files and exclusions before completing the migration.'],
      blocked: ['3 · Investigate', 'Planning is blocked', 'Global duplicate checks and classification are pending. Review any incomplete archive coverage. Review the evidence below. No migration has run.'],
    };
    const [stage, title, reason] = stages[m.next] ?? stages.blocked;
    $('#stage').textContent = stage;
    $('#nextAction').textContent = title;
    $('#why').textContent = reason;
    $('.actions').hidden = m.next === 'complete';
    $('#assess').hidden = m.next !== 'assess';
    $('#ask').hidden = $('#reset').hidden = !m.assessment;
    $('#interpretation').hidden = !m.assessment;
    $('#assessment').textContent = m.assessment ?? '';

    if (!$('.actions').closest('#guide')) $('#guide').append($('.actions'), $('#verification'));
  }
  showInventory(m);
  $('#inventory').textContent = (m.complete ? 'Listed ' : 'Saved so far · ') + number(m.count) +
    ' objects · ' + gb(m.bytes) + ' · ' + number(m.pages) + ' pages';
  $('#snapshot').textContent = m.pages ? 'Scan started ' + new Date(m.started).toLocaleString() +
    '. Rescan after source changes.' : 'Start a metadata scan. No model access required.';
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
  $('#verify').hidden = m.destination ? m.next !== 'verify' : !m.complete || m.offset === m.pages;
  $('#verify').textContent = m.offset || m.nextGroup || m.task === 'verify' ? 'Resume whole-object comparison' : 'Compare whole objects';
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

function display({ verification, readiness, batch, mission, approval, progress, warning, reason, evidence, reply, usage }) {
  if (readiness) showReadiness(readiness);
  if (check && verification) showVerification(verification);
  if (progress && !check) status(progress);
  if (progress && check && !check.batch) $('#activity').textContent = progress;
  if (warning) {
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
    } else message('Unknown or incomplete', warning);
  }
  if (evidence) message(evidence.label + ' · ' + evidence.tool, JSON.stringify(evidence.result, null, 2), 'pre');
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
for (const action of ['scan', 'assess', 'archives', 'verify', 'rescan']) {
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
async function run(action, question) {
  busy(true);
  $('#controls').hidden = false;
  if (action !== 'ask') {
    check = { initial: Number($('#archives').dataset.done), archives: action === 'archives', verify: action === 'verify', started: performance.now(), timer: setInterval(tick, 1000) };
    $('#verification').hidden = false;
    $('#activity').textContent = check.verify ? 'Preparing duplicate checks…' : 'Starting…';
    $('#volumeRead').textContent = '';
    $('#meter').removeAttribute('value');
    $('#meter').setAttribute('aria-label', check.archives ? 'ZIP candidates checked' : 'Job progress');
    tick();
    $('#verification').scrollIntoView({ block: 'nearest' });
  }
  $('#pause').hidden = action === 'ask' || action === 'assess';
  $('#pause').disabled = $('#cancel').disabled = false;
  $('#cancel').textContent = action === 'ask' ? 'Cancel and end chat' : 'Cancel';
  try {
    const response = await request('/' + action, { revision, question });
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
    if (action === 'ask') (stopped ? $('#reset') : $('#question')).focus({ preventScroll: true });
    else $('#guide').scrollIntoView({ block: 'nearest' });
  }
};
