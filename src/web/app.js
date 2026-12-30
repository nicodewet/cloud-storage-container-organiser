const $ = selector => document.querySelector(selector);
let code, revision, provider, stopped = false;
const status = message => $('[role=status]').textContent = message;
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
function showMission(m) {
  $('#mission').hidden = !m;
  if (!m) return;
  showSpend(m.spend);
  $('#inventory').textContent = (m.complete ? 'Listed ' : 'Saved so far · ') + number(m.count) +
    ' objects · ' + gb(m.bytes) + ' · ' + number(m.pages) + ' pages';
  $('#snapshot').textContent = m.pages ? 'Scan started ' + new Date(m.started).toLocaleString() +
    '. Rescan after source changes.' : 'Start a metadata scan. No model access required.';
  $('#checks').textContent = m.offset + ' of ' + m.pages + ' pages checked for duplicates · ' +
    m.verified + ' matching sets · ' + m.skipped + ' unverified reads';
  $('#scan').hidden = m.complete;
  $('#scan').textContent = m.pages ? 'Resume scan' : 'Start scan';
  $('#rescan').hidden = !m.pages;
  $('#verify').hidden = !m.complete || m.offset === m.pages;
  $('#verify').textContent = m.offset || m.nextGroup || m.task === 'verify' ? 'Resume duplicate checks' : 'Check for duplicates';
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
  row('Model response', null, limits.responseBytes, gb);
  row('Temporary storage', null, limits.stateBytes, gb);
}

function showApproval(q) {
  const panel = $('#approval');
  panel.hidden = false;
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
    $('#volume').textContent = 'Duplicate verification needs ' + gb(q.size) +
    '. Projected downloads ' + gb(q.projected) + ' (current threshold ' + gb(q.downloadLimit) +
    ').' + (q.increase ? ' Total transfer threshold rises from ' + gb(q.transferLimit) + ' to ' + gb(q.transferLimit + q.increase) + '.' : '');
    $('#rates').textContent = 'Assumed USD rates per GB — $' + q.rates.egress + ' internet transfer and $' +
    q.rates.retrieval + ' retrieval, plus one GET at $' + q.rates.gets +
    ' per 1,000. Actual charges vary by region, tier and allowances. Excludes tax and AI costs.';
  }
  $('#volume').textContent += ' Estimated total ' + usd(q.total) + ' against a budget of ' + usd(q.budget) + '.';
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
  for (const field of document.querySelectorAll('button,input')) field.disabled = value || (stopped && field.form?.id === 'ask');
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

function display({ batch, mission, approval, progress, warning, reason, evidence, reply, usage }) {
  if (progress) status(progress);
  if (warning) {
    const help = providerWarning(reason);
    if (reason === 'cancelled' && $('#pause').hidden) stopped = true;
    if (help) {
      stopped = true;
      message(provider + ' — ' + help[0], 'The model could not answer. ' + help[1] +
        '\nOnce resolved, select New conversation and ask again.');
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
for (const action of ['scan', 'verify', 'rescan']) {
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
  $('#pause').hidden = action === 'ask';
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
  finally { $('#controls').hidden = true; $('#approval').hidden = true; busy(false); (stopped ? $('#reset') : $('#question')).focus({ preventScroll: true }); }
};
