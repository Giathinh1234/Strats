/**
 * Auto-load on first API request: an OpenAI-compatible client (OpenCode) names a model
 * that is installed but not loaded. The host must start that model itself instead of
 * answering "not loaded" — the user should not have to load it in the app first.
 * Unknown/placeholder names keep the old behavior (null: gateway/runtime fallback).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { autoLoadModel } from '../server/native-gateway.mjs';

function makeControl({ mode = 'ready', installed = [{ model: 'qwen4-35b-a3b-compact' }] } = {}) {
  const calls = [];
  let refreshes = 0;
  const instances = [];
  const jobs = [];
  const control = {
    calls,
    instances,
    jobs,
    get refreshes() { return refreshes; },
    state: () => ({ installed: { models: installed }, catalog: { families: [] }, instances, jobs }),
    refresh: async () => { refreshes++; },
    resolveInstance(id) {
      const i = instances.find(x => x.id === id || x.apiModelId === id);
      if (!i) throw new Error('Choose a loaded model ID.');
      if (i.status !== 'ready') throw new Error('This model is not ready.');
      return i;
    },
    operation(kind, args) {
      calls.push([kind, args]);
      const job = { kind, model: args.model, state: 'running' };
      jobs.push(job);
      if (mode === 'ready') {
        const inst = { id: 'i1', apiModelId: args.model, model: args.model, status: 'loading' };
        instances.push(inst);
        setTimeout(() => { inst.status = 'ready'; job.state = 'done'; }, 20);
      } else if (mode === 'instance-error') {
        const inst = { id: 'i1', apiModelId: args.model, model: args.model, status: 'loading' };
        instances.push(inst);
        setTimeout(() => { inst.status = 'error'; inst.error = 'Engine stopped (exit 1).'; job.state = 'error'; job.error = inst.error; }, 10);
      } else if (mode === 'job-error') {
        setTimeout(() => { job.state = 'error'; job.error = 'The model files are not all here.'; }, 10);
      } // 'hang': never finishes
      return job;
    },
  };
  return control;
}

test('auto-load: an already-ready model returns without a load operation', async () => {
  const control = makeControl();
  control.instances.push({ id: 'i1', apiModelId: 'qwen4-35b-a3b-compact', model: 'qwen4-35b-a3b-compact', status: 'ready' });
  const got = await autoLoadModel(control, 'qwen4-35b-a3b-compact', { pollMs: 5 });
  assert.equal(got.id, 'i1');
  assert.deepEqual(control.calls, []);
});

test('auto-load: an installed but unloaded model is loaded, once, even for concurrent requests', async () => {
  const control = makeControl({ mode: 'ready' });
  const [a, b] = await Promise.all([
    autoLoadModel(control, 'qwen4-35b-a3b-compact', { pollMs: 5 }),
    autoLoadModel(control, 'qwen4-35b-a3b-compact', { pollMs: 5 }),
  ]);
  assert.equal(a.status, 'ready');
  assert.equal(b.status, 'ready');
  assert.deepEqual(control.calls, [['load', { model: 'qwen4-35b-a3b-compact' }]]);
});

test('auto-load: unknown and placeholder names are left to the existing fallback', async () => {
  const control = makeControl({ installed: [] });
  assert.equal(await autoLoadModel(control, 'gpt-4o', { pollMs: 5 }), null);
  assert.equal(await autoLoadModel(control, 'qwen4-35b-a3b-compact', { pollMs: 5 }), null);
  assert.equal(await autoLoadModel(control, undefined, { pollMs: 5 }), null);
  assert.equal(await autoLoadModel(control, '', { pollMs: 5 }), null);
  assert.deepEqual(control.calls, []);
});

test('auto-load: a failed engine start surfaces the engine error, not "not loaded"', async () => {
  const control = makeControl({ mode: 'instance-error' });
  await assert.rejects(autoLoadModel(control, 'qwen4-35b-a3b-compact', { pollMs: 5 }), /Engine stopped/);
});

test('auto-load: a load job that fails before an instance exists surfaces its error', async () => {
  const control = makeControl({ mode: 'job-error' });
  await assert.rejects(autoLoadModel(control, 'qwen4-35b-a3b-compact', { pollMs: 5 }), /files are not all here/);
});

test('auto-load: a load that never finishes times out with a plain sentence', async () => {
  const control = makeControl({ mode: 'hang' });
  control.instances.push({ id: 'i1', apiModelId: 'qwen4-35b-a3b-compact', model: 'qwen4-35b-a3b-compact', status: 'loading' });
  await assert.rejects(autoLoadModel(control, 'qwen4-35b-a3b-compact', { pollMs: 5, timeoutMs: 40 }), /timed out/);
  assert.deepEqual(control.calls, []);
});
