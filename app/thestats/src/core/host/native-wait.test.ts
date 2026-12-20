import test from 'node:test';
import assert from 'node:assert/strict';
import { waitForNativeModel } from './native-wait.ts';

test('waitForNativeModel resolves once the matching instance is ready', async () => {
  let calls = 0;
  const state = await waitForNativeModel('q2_0', {
    readState: async () => {
      calls += 1;
      return calls === 1
        ? { instances: [{ id: 'i1', model: 'q2_0', status: 'loading' }], jobs: [] }
        : { instances: [{ id: 'i1', model: 'q2_0', status: 'ready' }], jobs: [] };
    },
    pollMs: 1,
    timeoutMs: 1000,
  });
  assert.equal(state.instances?.[0]?.status, 'ready');
  assert.equal(calls, 2);
});

test('waitForNativeModel throws the recent load error instead of waiting forever', async () => {
  await assert.rejects(
    waitForNativeModel('q2_0', {
      readState: async () => ({
        instances: [],
        jobs: [{ kind: 'load', state: 'error', model: 'q2_0', error: 'not enough memory', startedAt: new Date().toISOString() }],
      }),
      pollMs: 1,
      timeoutMs: 1000,
    }),
    /not enough memory/,
  );
});

test('waitForNativeModel times out when nothing becomes ready', async () => {
  await assert.rejects(
    waitForNativeModel('q2_0', {
      readState: async () => ({ instances: [], jobs: [] }),
      pollMs: 1,
      timeoutMs: 10,
    }),
    /still loading/,
  );
});
