/**
 * Stateless Streamable HTTP MCP endpoint for The Strats.
 *
 * Lightweight on purpose: it runs inside the existing app host (Node), opens no
 * second listener, and starts no model until a tool asks for one. `strats_chat`
 * goes through the same `/v1/chat/completions` path as every other client, so
 * auto-load, tools forwarding and Qwen4 all behave the same.
 */
import { harnessInfo } from './harness-info.mjs';

export const MCP_PROTOCOL = '2025-06-18';
export const MCP_PROTOCOLS = [MCP_PROTOCOL, '2025-03-26', '2024-11-05'];

export const MCP_TOOLS = [
  {
    name: 'strats_server_status',
    description: 'Report whether The Strats local server is running, its API and MCP addresses, and the model list.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'strats_list_models',
    description: 'List installed The Strats models, whether each is loaded, and its context size. Calling a model loads it automatically.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'strats_chat',
    description: 'Send a chat completion to The Strats. The named installed model is loaded automatically on first use. Tool definitions are forwarded.',
    inputSchema: {
      type: 'object',
      properties: {
        model: { type: 'string', description: 'Installed model id. Optional when only one model is loaded.' },
        messages: {
          type: 'array',
          items: {
            type: 'object',
            properties: { role: { type: 'string' }, content: {} },
            required: ['role', 'content'],
          },
        },
        tools: { type: 'array', items: { type: 'object' }, description: 'OpenAI-style tool definitions, optional.' },
        temperature: { type: 'number' },
        max_tokens: { type: 'integer', minimum: 1 },
      },
      required: ['messages'],
    },
  },
];

function textResult(value) {
  return { content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] };
}
function errorResult(message) {
  return { content: [{ type: 'text', text: message }], isError: true };
}
const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
const rpcOk = (id, result) => ({ jsonrpc: '2.0', id, result });

/**
 * Handle one JSON-RPC message. Returns the response object, or null for a
 * notification (HTTP 202, no body). `ctx`:
 *   port, appVersion, getState(), qwen4(), getChatModel?(), fetcher, timeoutMs
 */
export async function mcpRpc(message, ctx = {}) {
  if (!message || typeof message !== 'object' || Array.isArray(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    return rpcError(message?.id, -32600, 'Invalid JSON-RPC request.');
  }
  const { id, method, params = {} } = message;
  const notification = id === undefined || id === null;
  if (method.startsWith('notifications/')) return null;
  if (notification) return null;

  if (method === 'initialize') {
    const asked = typeof params.protocolVersion === 'string' ? params.protocolVersion : MCP_PROTOCOL;
    const protocolVersion = MCP_PROTOCOLS.includes(asked) ? asked : MCP_PROTOCOL;
    return rpcOk(id, {
      protocolVersion,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'the-strats', version: ctx.appVersion ?? '0.1.2' },
      instructions: 'The Strats local server. Models load automatically on first use; use strats_list_models to see installed models.',
    });
  }
  if (method === 'ping') return rpcOk(id, {});
  if (method === 'tools/list') return rpcOk(id, { tools: MCP_TOOLS });

  if (method === 'tools/call') {
    const name = params?.name;
    const args = params?.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments) ? params.arguments : {};
    if (typeof name !== 'string' || !MCP_TOOLS.some(tool => tool.name === name)) return rpcError(id, -32602, `Unknown tool: ${String(name ?? '')}`);
    try {
      if (name === 'strats_server_status') {
        const info = harnessInfo({ port: ctx.port, state: ctx.getState?.() ?? {}, qwen4: (await ctx.qwen4?.()) ?? null, hostOnly: ctx.hostOnly ?? null });
        return rpcOk(id, textResult({
          running: true,
          background: true,
          baseUrl: info.baseUrl,
          mcpUrl: info.mcpUrl,
          apiKeyRequired: info.apiKeyRequired,
          tools: info.tools,
          autoStart: info.autoStart,
          engine: !info.hostOnly,
          ...(info.hostOnly ? { hostOnly: true, hostOnlyReason: info.hostOnly.reason, hostOnlyDetail: info.hostOnly.detail } : {}),
          models: info.models.map(m => ({ id: m.id, label: m.label, status: m.status, loaded: m.loaded })),
          note: info.note,
        }));
      }
      if (name === 'strats_list_models') {
        const info = harnessInfo({ port: ctx.port, state: ctx.getState?.() ?? {}, qwen4: (await ctx.qwen4?.()) ?? null, hostOnly: ctx.hostOnly ?? null });
        return rpcOk(id, textResult(info.models));
      }
      if (name === 'strats_chat') {
        if (ctx.hostOnly?.enabled) {
          return rpcOk(id, errorResult(`Host-only mode: ${ctx.hostOnly.reason} ${ctx.hostOnly.detail}`));
        }
        const messages = args.messages;
        if (!Array.isArray(messages) || !messages.length) return rpcOk(id, errorResult('messages must be a non-empty array of {role, content}.'));
        if (messages.length > 200) return rpcOk(id, errorResult('Too many messages (limit 200).'));
        const body = { messages, stream: false };
        if (typeof args.model === 'string' && args.model.trim()) body.model = args.model.trim();
        if (Array.isArray(args.tools)) body.tools = args.tools;
        if (typeof args.temperature === 'number' && Number.isFinite(args.temperature)) body.temperature = args.temperature;
        if (Number.isFinite(args.max_tokens)) body.max_tokens = Math.max(1, Math.min(32768, Math.trunc(args.max_tokens)));
        const fetcher = ctx.fetcher ?? fetch;
        const response = await fetcher(`http://127.0.0.1:${ctx.port}/v1/chat/completions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(ctx.timeoutMs ?? 600000),
        });
        const text = await response.text();
        let data = null;
        try { data = JSON.parse(text); } catch { /* plain text error */ }
        if (!response.ok) return rpcOk(id, errorResult(data?.error?.message ?? `The Strats returned HTTP ${response.status}.`));
        const choice = data?.choices?.[0];
        const answer = choice?.message?.content ?? '';
        const result = { model: data?.model ?? body.model ?? null, content: typeof answer === 'string' ? answer : JSON.stringify(answer), usage: data?.usage ?? null };
        if (choice?.message?.tool_calls) result.tool_calls = choice.message.tool_calls;
        if (choice?.finish_reason) result.finish_reason = choice.finish_reason;
        return rpcOk(id, textResult(result));
      }
      return rpcError(id, -32602, `Unknown tool: ${name}`);
    } catch (error) {
      return rpcOk(id, errorResult(String(error?.message ?? error ?? 'The tool failed.')));
    }
  }
  return rpcError(id, -32601, `Method not found: ${method}`);
}

/** HTTP side for the index.mjs request handler. */
export async function handleMcpHttp({ req, res, readBody, ctx }) {
  const allow = 'POST, OPTIONS';
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { allow, 'access-control-allow-origin': 'http://127.0.0.1', 'access-control-allow-headers': 'content-type, accept, mcp-protocol-version' });
    res.end();
    return;
  }
  if (req.method !== 'POST') {
    res.writeHead(405, { allow, 'content-type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Use POST for MCP requests.' } }));
    return;
  }
  let message;
  try {
    const body = await readBody(req, 4 * 1024 * 1024);
    message = typeof body === 'string' ? JSON.parse(body) : body;
  } catch {
    res.writeHead(400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error.' } }));
    return;
  }
  const batch = Array.isArray(message);
  if (batch && !message.length) {
    res.writeHead(400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid JSON-RPC request.' } }));
    return;
  }
  const answers = (batch ? await Promise.all(message.map(one => mcpRpc(one, ctx))) : [await mcpRpc(message, ctx)]).filter(Boolean);
  if (!answers.length) {
    res.writeHead(202, { 'content-type': 'application/json' });
    res.end();
    return;
  }
  res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(batch ? answers : answers[0]));
}
