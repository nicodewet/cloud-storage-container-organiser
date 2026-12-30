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
async function reset() {
  busy(true);
  try {
    const info = await (await request('/new', {})).json();
    revision = info.revision;
    provider = info.provider === 'openai' ? 'OpenAI' : info.provider === 'anthropic' ? 'Anthropic' : 'Model provider';
    showReadiness(info);
    $('#scope').textContent = info.scope;
    $('#privacy').textContent = info.provider + ' may receive your messages, relevant conversation, names, paths and investigation metadata. File contents stay local. Keep secrets out of questions.';
    $('article').replaceChildren();
    $('#limits').textContent = JSON.stringify(info.limits, null, 2);
    $('#usage').textContent = $('#question').value = '';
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

function display({ progress, warning, reason, evidence, reply, usage }) {
  if (progress) status(progress);
  if (warning) {
    const help = providerWarning(reason);
    if (help) {
      stopped = true;
      message(provider + ' — ' + help[0], 'The model could not answer. ' + help[1] +
        '\nOnce resolved, select New conversation and ask again.');
    } else message('Unknown or incomplete', warning);
  }
  if (evidence) message(evidence.label + ' · ' + evidence.tool, JSON.stringify(evidence.result, null, 2), 'pre');
  if (reply) message('Agent interpretation · check against tool evidence', reply);
  if (usage) $('#usage').textContent = JSON.stringify(usage, null, 2);
}
$('#ask').onsubmit = async event => {
  event.preventDefault();
  const question = $('#question').value.trim();
  if (!question) return;
  busy(true);
  try {
    const response = await request('/ask', { revision, question });
    message('You', question);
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
  finally { busy(false); (stopped ? $('#reset') : $('#question')).focus({ preventScroll: true }); }
};
