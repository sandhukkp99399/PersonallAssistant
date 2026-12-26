import { createServer, type Server } from 'node:http';
import { afterEach, expect, it } from 'vitest';
import { anthropicText } from '../src/ai/anthropic';
import { openaiText } from '../src/ai/openai';

/** Runs the real SDK adapters against a local server that speaks each vendor's wire format. */
let server: Server;
const bodies: any[] = [];
async function vendor(status: number, ...replies: string[]) {
  bodies.length = 0;
  server = createServer((req, res) => {
    let b = '';
    req
      .on('data', (c) => (b += c))
      .on('end', () => {
        bodies.push(JSON.parse(b));
        res.writeHead(status, { 'Content-Type': status === 200 ? 'text/event-stream' : 'application/json', 'x-should-retry': 'false' });
        res.end(replies.shift() ?? '{}');
      });
  }).listen(0);
  await new Promise((r) => server.once('listening', r));
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}
afterEach(() => void server.close());
const sse = (...e: any[]) => e.map((x) => `event: ${x.type}\ndata: ${JSON.stringify(x)}\n\n`).join('');
const tool = { name: 'create_task', description: 'd', inputSchema: { type: 'object', properties: {} } };
const user = { role: 'user' as const, content: [{ type: 'text' as const, text: 'hi' }] };
const start = {
  type: 'message_start',
  message: {
    id: 'm',
    type: 'message',
    role: 'assistant',
    model: 'claude-opus-5-6',
    content: [],
    stop_reason: null,
    stop_sequence: null,
    usage: { input_tokens: 7, output_tokens: 0 },
  },
};
const end = (stop_reason: string) => [
  { type: 'message_delta', delta: { stop_reason, stop_sequence: null }, usage: { output_tokens: 5 } },
  { type: 'message_stop' },
];
const callBlocks = (json: string) => [
  { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig' } },
  { type: 'content_block_stop', index: 0 },
  { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'tu', name: 'create_task', input: {} } },
  { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: json } },
  { type: 'content_block_stop', index: 1 },
];

it('anthropic: streams text, returns tool calls and replays its own blocks unchanged', async () => {
  const text = [
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Done' } },
    { type: 'content_block_stop', index: 0 },
  ];
  const baseURL = await vendor(
    200,
    sse(start, ...callBlocks('{"title":"A"}'), ...end('tool_use')),
    sse(start, ...text, ...end('end_turn')),
  );
  const p = anthropicText({ apiKey: 'k', baseURL, model: 'claude-opus-5-6', effort: 'medium' });
  const one = await p.stream({ system: 's', messages: [user], tools: [tool] });
  expect(one).toMatchObject({
    stop: 'tools',
    toolCalls: [{ id: 'tu', name: 'create_task', input: { title: 'A' } }],
    usage: { input: 7, output: 5 },
  });
  let shown = '';
  const two = await p.stream({
    system: 's',
    tools: [tool],
    onText: (d) => (shown += d),
    messages: [
      user,
      { role: 'assistant', text: '', toolCalls: one.toolCalls, native: one.native },
      { role: 'tool', results: [{ id: 'tu', content: 'ok' }] },
    ],
  });
  expect([shown, two.stop]).toEqual(['Done', 'end']);
  expect(bodies[1].messages[1].content[0]).toMatchObject({ type: 'thinking', signature: 'sig' });
  expect(bodies[1].messages[2].content[0]).toMatchObject({ type: 'tool_result', tool_use_id: 'tu' });
  expect(bodies[0]).toMatchObject({ model: 'claude-opus-5-6', output_config: { effort: 'medium' }, fallbacks: 'default' });
});
it('anthropic: never runs a tool call that was cut off', async () => {
  const baseURL = await vendor(200, sse(start, ...callBlocks('{"title":"A"}'), ...end('max_tokens')));
  const r = await anthropicText({ apiKey: 'k', baseURL, model: 'claude-opus-5-6', effort: 'low' }).stream({
    system: 's',
    messages: [user],
    tools: [tool],
  });
  expect(r).toMatchObject({ stop: 'length', toolCalls: [] });
});
it('maps vendor errors to clear messages without leaking details', async () => {
  const baseURL = await vendor(
    401,
    JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key SECRET' } }),
  );
  await expect(
    anthropicText({ apiKey: 'k', baseURL, model: 'claude-opus-5-6', effort: 'low' }).stream({ system: 's', messages: [user] }),
  ).rejects.toMatchObject({ code: 'provider_error', message: expect.not.stringContaining('SECRET') });
});
it('openai-compatible: assembles split tool calls and flags broken JSON', async () => {
  const chunk = (delta: object, finish_reason: string | null = null) =>
    `data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
  const call = (index: number, a: string, id?: string) =>
    chunk({ tool_calls: [{ index, ...(id && { id }), function: { ...(id && { name: 'create_task' }), arguments: a } }] });
  const baseURL = await vendor(
    200,
    chunk({ content: 'Hi' }) +
      call(0, '{"ti', 'a') +
      call(0, 'tle":"A"}') +
      call(1, '{bad', 'b') +
      chunk({}, 'tool_calls') +
      'data: [DONE]\n\n',
  );
  const r = await openaiText({ apiKey: 'k', baseURL, model: 'm' }).stream({ system: 's', messages: [user], tools: [tool] });
  expect(r).toMatchObject({
    text: 'Hi',
    stop: 'tools',
    toolCalls: [
      { id: 'a', input: { title: 'A' } },
      { id: 'b', input: null },
    ],
  });
});
it('gemini: separates calls sent without an index and returns their signature', async () => {
  const chunk = (delta: object, finish_reason: string | null = null) =>
    `data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
  const call = (id: string, title: string, extra = {}) =>
    chunk({ tool_calls: [{ id, type: 'function', function: { name: 'create_task', arguments: JSON.stringify({ title }) }, ...extra }] });
  const extra_content = { google: { thought_signature: 'sig' } };
  const baseURL = await vendor(
    200,
    call('a', 'Milk', { extra_content }) + call('b', 'Call') + chunk({}, 'stop') + 'data: [DONE]\n\n',
    chunk({ content: 'Ready' }, 'stop') + 'data: [DONE]\n\n',
  );
  const ai = openaiText({ apiKey: 'k', baseURL, model: 'm' });
  const r = await ai.stream({ system: 's', messages: [user], tools: [tool] });
  expect(r.toolCalls.map((c) => [c.id, c.input])).toEqual([
    ['a', { title: 'Milk' }],
    ['b', { title: 'Call' }],
  ]);
  await ai.stream({
    system: 's',
    messages: [
      user,
      { role: 'assistant', text: r.text, toolCalls: r.toolCalls, native: r.native },
      { role: 'tool', results: r.toolCalls.map((c) => ({ id: c.id, content: 'ok' })) },
    ],
  });
  const sent = bodies[1].messages.find((m: any) => m.role === 'assistant').tool_calls;
  expect(sent[0].extra_content).toEqual(extra_content);
  expect(sent[1]).not.toHaveProperty('extra_content');
});
