import { nativeModelEntries } from './native-models.mjs';

/** What a harness needs to use this app's OpenAI-compatible API without knowing the UI. */
export function harnessInfo({ port, state, qwen4, hostOnly = null } = {}) {
  const hostOnlyOn = hostOnly?.enabled === true;
  const rows = hostOnlyOn ? [] : nativeModelEntries(state?.instances, state?.installed?.models);
  const models = rows
    .filter(row => !row.alias_of)
    .map(row => ({
      id: row.id,
      label: row.meta?.label ?? row.id,
      status: row.status?.value ?? 'available',
      loaded: row.status?.value === 'loaded',
      installed: true,
      context: row.meta?.n_ctx ?? row.context_length ?? null,
    }));
  if (qwen4 && !hostOnlyOn) {
    const row = {
      id: qwen4.id,
      label: qwen4.meta?.label ?? qwen4.id,
      status: qwen4.status?.value ?? 'available',
      loaded: qwen4.status?.value === 'loaded',
      installed: true,
      context: qwen4.meta?.context ?? null,
    };
    const existing = models.findIndex(model => model.id === row.id);
    if (existing >= 0) models[existing] = row;
    else models.push(row);
  }
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    mcpUrl: `http://127.0.0.1:${port}/mcp`,
    apiKeyRequired: false,
    tools: true,
    autoStart: !hostOnlyOn,
    background: true,
    ...(hostOnlyOn ? { hostOnly: { enabled: true, kind: hostOnly.kind, reason: hostOnly.reason, detail: hostOnly.detail } } : {}),
    models,
    note: hostOnlyOn
      ? `Host-only mode: ${hostOnly.reason} The MCP endpoint and status tools run, but model loading and inference are disabled. ${hostOnly.detail}`
      : 'Send OpenAI-style chat completions to baseUrl, or connect an MCP client to mcpUrl. It runs in the app background without loading a model until a request names one; tool definitions are forwarded.',
  };
}
