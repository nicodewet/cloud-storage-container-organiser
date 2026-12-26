import { createServer } from 'node:http';

/** A scripted OpenAI-compatible model that records everything it is sent. */
export async function fakeModel(toolCalls, reply = "Fixture report.") {
  const bodies = [], auth = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    bodies.push(body);
    auth.push(req.headers.authorization);
    const call = toolCalls[bodies.length - 1];
    if (call === 'fail') return res.writeHead(400).end('CANARY-ERROR-SECRET');
    const delta = call
      ? { role: 'assistant', tool_calls: [{ index: 0, id: `call_${bodies.length}`, type: 'function', function: { name: call[0], arguments: JSON.stringify(call[1]) } }] }
      : { role: 'assistant', content: typeof reply === 'function' ? reply(bodies.length) : reply };
    const base = { id: 'x', object: 'chat.completion.chunk', created: 1, model: 'fixture' };
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const chunk of [
      { ...base, choices: [{ index: 0, delta, finish_reason: null }] },
      { ...base, choices: [{ index: 0, delta: {}, finish_reason: call ? 'tool_calls' : 'stop' }] },
      { ...base, choices: [], usage: { prompt_tokens: 1000, completion_tokens: 10, total_tokens: 1010 } },
    ]) res.write(`data: ${JSON.stringify(chunk)}\n\n`);
    res.end('data: [DONE]\n\n');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return { bodies, auth, close: () => server.close(), provider: { name: 'fixture', api: 'chat-completions', baseUrl: `http://127.0.0.1:${server.address().port}/v1` } };
}
