import test from 'node:test';
import assert from 'node:assert/strict';
import { nativeModelEntries, nativeSummary } from '../server/native-models.mjs';
import { harnessInfo } from '../server/harness-info.mjs';

const ready = {
  id: 'instance-1',
  apiModelId: 'qwen3.8-flash-next',
  model: 'q2_0',
  label: 'Qwen3.8 Flash Next Q2_0',
  status: 'ready',
  context: 131072,
  gpus: [0],
  vision: false,
  aliases: ['Strata'],
};

const installed = [
  { model: 'q2_0', model_name: 'Qwen3.8 Flash Next Q2_0', ready: true, context: 131072 },
  { model: 'inkling-2-mini-sq-10', model_name: 'Inkling 2 Mini SQ10', ready: true, context: 65536 },
  { model: 'broken-model', model_name: 'Broken Model', ready: false, context: 32768 },
];

test('installed models that are not loaded are listed as available, once each', () => {
  const rows = nativeModelEntries([ready], installed);
  assert.deepEqual(rows.map(row => row.id), ['qwen3.8-flash-next', 'Strata', 'inkling-2-mini-sq-10', 'broken-model']);
  const inkling = rows.find(row => row.id === 'inkling-2-mini-sq-10');
  assert.equal(inkling.status.value, 'available');
  assert.equal(inkling.meta.installed, true);
  assert.equal(inkling.meta.loaded, false);
  assert.equal(inkling.context_length, 65536);
  const broken = rows.find(row => row.id === 'broken-model');
  assert.equal(broken.status.value, 'unavailable');
  assert.equal(broken.meta.ready, false);
});

test('harness info names the API, tools, auto-start and every model without duplicates', () => {
  const qwen4 = {
    id: 'qwen4-35b-a3b-compact',
    object: 'model',
    status: { value: 'available' },
    meta: { label: 'Qwen4 35B A3B', context: 262144, loaded: false },
  };
  const info = harnessInfo({ port: 47837, state: { instances: [ready], installed: { models: installed } }, qwen4 });
  assert.equal(info.baseUrl, 'http://127.0.0.1:47837/v1');
  assert.equal(info.apiKeyRequired, false);
  assert.equal(info.tools, true);
  assert.equal(info.autoStart, true);
  assert.deepEqual(info.models.map(model => model.id), [
    'qwen3.8-flash-next',
    'inkling-2-mini-sq-10',
    'broken-model',
    'qwen4-35b-a3b-compact',
  ]);
  assert.equal(info.models.find(model => model.id === 'qwen3.8-flash-next').loaded, true);
  assert.equal(info.models.find(model => model.id === 'inkling-2-mini-sq-10').installed, true);
});

test('the local Qwen4 model wins over a stale installed Control card with the same id', () => {
  const qwen4 = {
    id: 'qwen4-35b-a3b-compact',
    object: 'model',
    status: { value: 'available' },
    meta: { label: 'Qwen4 35B A3B', context: 262144, loaded: false },
  };
  const state = {
    instances: [],
    installed: { models: [{ model: 'qwen4-35b-a3b-compact', model_name: 'Broken compact', ready: false }] },
  };
  const info = harnessInfo({ port: 47837, state, qwen4 });
  assert.equal(info.models.length, 1);
  assert.equal(info.models[0].status, 'available');
  assert.equal(info.models[0].label, 'Qwen4 35B A3B');
  assert.equal(info.models[0].context, 262144);
});

test('health summary prefers the default ready instance, then loading, then idle', () => {
  assert.deepEqual(nativeSummary({ instances: [ready], defaultId: 'instance-1' }), {
    state: 'ready',
    id: 'instance-1',
    label: 'Qwen3.8 Flash Next Q2_0',
    model: 'q2_0',
  });
  const loading = { ...ready, id: 'instance-2', status: 'loading', label: 'Loading model' };
  assert.deepEqual(nativeSummary({ instances: [ready, loading], defaultId: 'instance-2' }), {
    state: 'loading',
    id: 'instance-2',
    label: 'Loading model',
    model: 'q2_0',
  });
  assert.deepEqual(nativeSummary({ instances: [] }), { state: 'idle' });
});
