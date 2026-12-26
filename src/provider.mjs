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
        await response.body?.cancel();
        throw new Error();
      }
      const data = await boundedBody(response.body, limits.responseBytes);
      if (sensitive(data)) throw new GuardrailError('sensitive_response');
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
