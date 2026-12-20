import { nativeModelEntries } from './native-models.mjs';

/** What a harness needs to use this app's OpenAI-compatible API without knowing the UI. */
export function harnessInfo({ port, state, qwen4 } = {}) {
  const rows = nativeModelEntries(state?.instances, state?.installed?.models);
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
  if (qwen4) {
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
    apiKeyRequired: false,
    tools: true,
    autoStart: true,
    models,
    note: 'Send OpenAI-style chat completions to baseUrl. An installed model is loaded automatically on first use; tool definitions are forwarded.',
  };
}
