const $ = selector => document.querySelector(selector);
let code, revision;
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
  for (const field of document.querySelectorAll('button,input')) field.disabled = value;
}
async function reset() {
  busy(true);
  try {
    const info = await (await request('/new', {})).json();
    revision = info.revision;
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
function display({ progress, warning, evidence, reply, usage }) {
  if (progress) status(progress);
  if (warning) message('Unknown or incomplete', warning);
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
  finally { busy(false); $('#question').focus({ preventScroll: true }); }
};
