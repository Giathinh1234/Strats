import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { mcpRpc, MCP_TOOLS, handleMcpHttp } from '../server/mcp-http.mjs';
import { readBody } from '../server/util.mjs';
import { oversizeStreamingPlan } from '../server/native-resources.mjs';
import { checkComponentUpdates } from '../server/updates.mjs';
import { harnessInfo } from '../server/harness-info.mjs';

const state = { instances: [], installed: { models: [{ model: 'q2_0', model_name: 'Qwen3.8', ready: true, context: 131072 }] } };
const ctx = (extra = {}) => ({ port: 47837, appVersion: '0.1.2', getState: () => state, qwen4: () => null, ...extra });

test('mcp initialize, ping and tools/list work over JSON-RPC', async () => {
  const init = await mcpRpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }, ctx());
  assert.equal(init.result.protocolVersion, '2025-06-18');
  assert.equal(init.result.serverInfo.name, 'the-strats');
  assert.equal((await mcpRpc({ jsonrpc: '2.0', id: 2, method: 'ping' }, ctx())).result && true, true);
  const list = await mcpRpc({ jsonrpc: '2.0', id: 3, method: 'tools/list' }, ctx());
  assert.deepEqual(list.result.tools.map(t => t.name), MCP_TOOLS.map(t => t.name));
  assert.equal(await mcpRpc({ jsonrpc: '2.0', method: 'notifications/initialized' }, ctx()), null);
});

test('mcp HTTP route reads the JSON body readBody already parsed', async () => {
  const req = Readable.from([Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }))]);
  req.method = 'POST';
  let status = 0;
  let body = '';
  const res = { writeHead(code) { status = code; }, end(chunk) { body = chunk ?? ''; } };
  await handleMcpHttp({ req, res, readBody, ctx: ctx() });
  assert.equal(status, 200);
  assert.equal(JSON.parse(body).result.protocolVersion, '2025-06-18');
});

test('mcp status and list_models include mcpUrl and installed models', async () => {
  const status = await mcpRpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'strats_server_status' } }, ctx());
  const payload = JSON.parse(status.result.content[0].text);
  assert.equal(payload.mcpUrl, 'http://127.0.0.1:47837/mcp');
  assert.equal(payload.models[0].id, 'q2_0');
  const list = await mcpRpc({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'strats_list_models' } }, ctx());
  assert.equal(JSON.parse(list.result.content[0].text)[0].label, 'Qwen3.8');
});

test('mcp strats_chat forwards to /v1/chat/completions and returns the answer', async () => {
  let sent = null;
  const fetcher = async (url, options) => {
    sent = { url, body: JSON.parse(options.body) };
    return new Response(JSON.stringify({ model: 'q2_0', choices: [{ message: { role: 'assistant', content: 'Hello there' }, finish_reason: 'stop' }], usage: { total_tokens: 5 } }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const answer = await mcpRpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'strats_chat', arguments: { model: 'q2_0', messages: [{ role: 'user', content: 'hi' }], tools: [{ type: 'function', function: { name: 'x' } }] } } }, ctx({ fetcher }));
  assert.equal(sent.url, 'http://127.0.0.1:47837/v1/chat/completions');
  assert.deepEqual(sent.body.tools, [{ type: 'function', function: { name: 'x' } }]);
  assert.equal(JSON.parse(answer.result.content[0].text).content, 'Hello there');
  const bad = await mcpRpc({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'strats_chat', arguments: { messages: [] } } }, ctx({ fetcher }));
  assert.equal(bad.result.isError, true);
});

test('harnessInfo exposes the MCP URL and background note', () => {
  const info = harnessInfo({ port: 47837, state });
  assert.equal(info.baseUrl, 'http://127.0.0.1:47837/v1');
  assert.equal(info.mcpUrl, 'http://127.0.0.1:47837/mcp');
  assert.equal(info.background, true);
});

test('oversizeStreamingPlan adds a bounded resident budget only for oversized models', () => {
  const big = oversizeStreamingPlan({ args: [] }, { ram_gb: 16 }, { arenaGb: 20 });
  assert.ok(big);
  assert.equal(big.streaming, true);
  assert.deepEqual(big.args, ['--resident-budget-gib', '4']);
  assert.equal(oversizeStreamingPlan({ args: [] }, { ram_gb: 16 }, { arenaGb: 2 }), null);
  assert.equal(oversizeStreamingPlan({ args: ['--mmap-experts'] }, { ram_gb: 16 }, { arenaGb: 20 }), null);
  assert.equal(oversizeStreamingPlan({ arch: 'qwen4exp_q4_lite', args: [] }, { ram_gb: 16 }, { arenaGb: 20 }), null);
  assert.equal(oversizeStreamingPlan({ args: [] }, { ram_gb: 0 }, { arenaGb: 20 }), null);
});

test('update check ignores upstream Strata app updates and only offers fork app updates', async () => {
  const control = {
    version: '0.1.85',
    updateCheck: async () => ({ engine: { status: 'current', installed: { version: '0.1.85' } }, control: { status: 'current' }, app: { status: 'available', offered: '0.2.35', notes: 'upstream' } }),
  };
  const current = await checkComponentUpdates({ control, appUpdater: { check: async () => ({ available: false, version: '0.1.2' }) }, appVersion: '0.1.2' });
  assert.equal(current.strata.status, 'current');
  assert.equal(current.strata.canInstall, false);
  assert.notEqual(current.strata.latestVersion, '0.2.35');
  const fork = await checkComponentUpdates({ control, appUpdater: { check: async () => ({ available: true, version: '0.1.3' }) }, appVersion: '0.1.2' });
  assert.equal(fork.strata.status, 'available');
  assert.equal(fork.strata.latestVersion, '0.1.3');
  assert.equal(fork.strata.canInstall, true);
  const noFeed = await checkComponentUpdates({ control, appUpdater: { check: async () => { throw new Error('Could not fetch a valid release JSON from the remote'); } }, appVersion: '0.1.2' });
  assert.equal(noFeed.strata.status, 'current');
  assert.equal(noFeed.strata.canInstall, false);
});
