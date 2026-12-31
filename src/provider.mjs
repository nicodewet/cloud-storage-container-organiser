// Keep the real provider key out of the harness. Even retries and automatic
// summary calls must cross this private, per-conversation accounting boundary.
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { GuardrailError } from './s3.mjs';

export async function boundedBody(stream, limit, reason = 'payload_limit', onSize) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    onSize?.(size); // The rejected chunk also crossed the network.
    if (size > limit) throw new GuardrailError(reason);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

// Only local labels can enter the audit or UI. Provider messages, codes and
// parameter names may contain arbitrary data, even on a successful HTTP request.
const failureReasons = new Map([
  ['credit_balance_exhausted', 'provider_credit_balance_exhausted'],
  ['organization_spend_limit_exceeded', 'provider_billing_limit'],
  ['insufficient_quota', 'provider_quota_exhausted'],
  ['billing_hard_limit_reached', 'provider_billing_limit'],
  ['rate_limit_exceeded', 'provider_rate_limit'],
  ['invalid_api_key', 'provider_access_denied'],
  ['model_not_found', 'provider_model_unavailable'],
  ['context_length_exceeded', 'provider_context_limit'],
  ['invalid_function_parameters', 'provider_rejected_tool_schema'],
  ['invalid_request_error', 'provider_invalid_request'],
  ['unsupported_parameter', 'provider_unsupported_parameter'],
  ['server_error', 'provider_server_error'],
  ['service_unavailable', 'provider_unavailable'],
  ['content_filter', 'provider_safety_filter'],
]);

function failureReason(error) {
  return failureReasons.get(error?.code) ?? failureReasons.get(error?.type);
}

// Stop explicit terminal failures before the SDK retries a capped response.
// Only inspect SSE event types, never match text inside an answer.
function checkResponsesStream(data) {
  for (const record of data.split(/\r?\n\r?\n/)) {
    const payload = record.split(/\r?\n/).filter(line => line.startsWith('data:'))
      .map(line => line.slice(5)).join('\n');
    if (!payload) continue;
    let event;
    try { event = JSON.parse(payload); } catch { continue; } // SDK handles malformed streams
    if (event?.type === 'response.incomplete') {
      const reason = event.response?.incomplete_details?.reason;
      throw new GuardrailError(reason === 'max_output_tokens' ? 'provider_output_token_limit' : 'provider_response_incomplete');
    }
    if (event?.type === 'response.failed' || event?.type === 'error') {
      const failed = event.type === 'response.failed';
      const error = failed ? event.response?.error : event.error ?? event;
      const reason = failureReason(error);
      throw new GuardrailError(reason ?? (failed ? 'provider_response_failed' : 'provider_stream_error'));
    }
  }
}

async function requestModel(provider, key, body, signal, responseBytes, send = fetch) {
  const anthropic = provider.api === 'anthropic';
  const endpoint = anthropic ? 'https://api.anthropic.com/v1/messages'
    : provider.api === 'responses' ? 'https://api.openai.com/v1/responses'
    : provider.baseUrl + '/chat/completions'; // injected local test provider
  const response = await send(endpoint, {
    method: 'POST', signal, redirect: 'error', body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', ...(anthropic
      ? { 'x-api-key': key, 'anthropic-version': '2023-06-01' }
      : { authorization: 'Bearer ' + key }) },
  });
  if (!response.ok) {
    if (response.status === 429 || [400, 404].includes(response.status)) {
      const payload = await boundedBody(response.body, responseBytes, 'model_error_payload_limit');
      let reason;
      try { reason = failureReason(JSON.parse(payload)?.error); } catch { /* use HTTP status */ }
      if (reason) throw new GuardrailError(reason);
    } else await response.body?.cancel();
    if ([401, 403].includes(response.status)) throw new GuardrailError('provider_access_denied');
    if (response.status === 429) throw new GuardrailError('provider_rate_or_quota_limit');
    if (response.status === 404) throw new GuardrailError('provider_model_unavailable');
    throw new Error();
  }
  return response;
}

// Separate from conversation budgets. Never send a tool, question or storage scope.
export async function checkAccess({ provider, key, model, audit, send = fetch }) {
  const openai = provider.api === 'responses';
  if (!openai && provider.api !== 'anthropic') throw new Error('Unknown provider');
  const body = openai ? { model, input: 'Reply OK.', max_output_tokens: 16, store: false }
    : { model, messages: [{ role: 'user', content: 'Reply OK.' }], max_tokens: 16 };
  if (!/^[a-zA-Z0-9._:-]{1,160}$/.test(model)) return 'provider_model_unavailable';
  audit('readiness_attempt', { provider: provider.name, inputBytes: Buffer.byteLength(JSON.stringify(body)), maxOutputTokens: 16 });
  let reason = null;
  try {
    const response = await requestModel(provider, key, body, AbortSignal.timeout(10000), 32768, send);
    const data = JSON.parse(await boundedBody(response.body, 32768));
    const accepted = openai ? data.status === 'completed' ||
      (data.status === 'incomplete' && data.incomplete_details?.reason === 'max_output_tokens')
      : data.type === 'message' && data.role === 'assistant';
    if (data.error || !accepted) reason = failureReason(data.error) ?? 'provider_failed';
  } catch (error) {
    reason = error instanceof GuardrailError ? error.code : 'provider_failed';
  }
  audit('readiness_result', { reason });
  return reason;
}

export async function openProvider({ provider, key, limits, usage, sensitive, reserve, account, signal, audit, checkState, fail }) {
  const token = randomBytes(32).toString('hex');
  const anthropic = provider.api === 'anthropic';
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.headers.origin || req.headers.host !== '127.0.0.1:' + server.address().port ||
        (anthropic ? req.headers['x-api-key'] !== token : req.headers.authorization !== 'Bearer ' + token)) {
      audit('provider_access_denied');
      return res.writeHead(403).end();
    }
    try {
      const active = signal();
      active.throwIfAborted();
      checkState();
      const raw = await boundedBody(req, limits.contextBytes, 'model_request_payload_limit');
      if (sensitive(raw)) throw new GuardrailError('sensitive_context');
      const body = JSON.parse(raw);
      const field = provider.api === 'responses' ? 'max_output_tokens'
        : 'max_completion_tokens' in body ? 'max_completion_tokens' : 'max_tokens';
      const output = Math.min(body[field] ?? Infinity, limits.maxOutputTokensPerCall, limits.maxOutputTokens - usage.outputReserved);
      const input = Buffer.byteLength(raw) + 2048; // conservative byte allowance plus provider framing
      if (usage.modelCalls >= limits.maxModelCalls) throw new GuardrailError('model_call_limit');
      if (input + usage.inputReserved > limits.maxInputTokens) throw new GuardrailError('input_token_limit');
      if (!Number.isSafeInteger(output) || output < 1) throw new GuardrailError('output_token_limit');
      body[field] = output;
      let reserved = Math.min(limits.initialResponseBytes, limits.responseBytes);
      reserve(input + reserved);
      usage.modelCalls++;
      usage.inputReserved += input;
      usage.outputReserved += output;
      await account?.('model', { input, output });
      active.throwIfAborted();
      audit('provider_attempt', { ...usage });
      const requestSignal = AbortSignal.any([active, AbortSignal.timeout(limits.requestMs)]);
      const response = await requestModel(provider, key, body, requestSignal, reserved);
      // Count stream framing too. Reserve only the additional transfer as it arrives.
      const data = await boundedBody(response.body, limits.responseBytes, 'model_response_payload_limit', size => {
        if (size <= reserved) return;
        reserve(size - reserved);
        reserved = size;
      });
      checkState(reserved);
      audit('provider_response_size', { bytes: Buffer.byteLength(data) });
      if (sensitive(data)) throw new GuardrailError('sensitive_response');
      if (provider.api === 'responses') checkResponsesStream(data);
      checkState();
      res.writeHead(200, { 'content-type': 'text/event-stream' }).end(data);
    } catch (error) {
      fail(error instanceof GuardrailError ? error.code : error?.name === 'TimeoutError' ? 'provider_timeout' : 'provider_failed');
      res.writeHead(400).end();
    }
  });
  server.maxConnections = 8;
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    config: {
      name: 'metered', api: provider.api, ...(anthropic && { promptCaching: false }),
      baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1',
      credentials: { apiKey: token, storage: 'memory' },
    },
    close() { server.close(); server.closeAllConnections(); },
  };
}
