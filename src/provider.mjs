// Keep the real provider key out of the harness. Even retries and automatic
// summary calls must cross this private, per-conversation accounting boundary.
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { GuardrailError } from './s3.mjs';

export async function boundedBody(stream, limit) {
  const chunks = [];
  for await (const chunk of stream) {
    limit -= chunk.length;
    if (limit < 0) throw new GuardrailError('payload_limit');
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

export async function openProvider({ provider, key, limits, usage, sensitive, reserve, signal, audit, checkState, fail }) {
  const token = randomBytes(32).toString('hex');
  const anthropic = provider.api === 'anthropic';
  const endpoint = anthropic ? 'https://api.anthropic.com/v1/messages'
    : provider.api === 'responses' ? 'https://api.openai.com/v1/responses'
    : provider.baseUrl + '/chat/completions'; // injected local test provider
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
      const raw = await boundedBody(req, limits.contextBytes);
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
      reserve(input + limits.responseBytes);
      usage.modelCalls++;
      usage.inputReserved += input;
      usage.outputReserved += output;
      audit('provider_attempt', { ...usage });
      const response = await fetch(endpoint, {
        method: 'POST', signal: active, redirect: 'error', body: JSON.stringify(body),
        headers: { 'content-type': 'application/json', ...(anthropic
          ? { 'x-api-key': key, 'anthropic-version': '2023-06-01' }
          : { authorization: 'Bearer ' + key }) },
      });
      if (!response.ok) {
        if (response.status === 429 || response.status === 400) {
          const payload = await boundedBody(response.body, limits.responseBytes);
          let reason;
          try { reason = failureReason(JSON.parse(payload)?.error); } catch { /* use HTTP status */ }
          if (reason) throw new GuardrailError(reason);
        } else await response.body?.cancel();
        if ([401, 403].includes(response.status)) throw new GuardrailError('provider_access_denied');
        if (response.status === 429) throw new GuardrailError('provider_rate_or_quota_limit');
        throw new Error();
      }
      const data = await boundedBody(response.body, limits.responseBytes);
      if (sensitive(data)) throw new GuardrailError('sensitive_response');
      if (provider.api === 'responses') checkResponsesStream(data);
      checkState();
      res.writeHead(200, { 'content-type': 'text/event-stream' }).end(data);
    } catch (error) {
      fail(error instanceof GuardrailError ? error.code : 'provider_failed');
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
