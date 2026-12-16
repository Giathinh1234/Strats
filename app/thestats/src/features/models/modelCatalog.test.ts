import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGenerations, generationLabel, loadPolicy } from './modelCatalog.ts';
import type { HostCatalogFamily, HostNativeState, MachineGuardState } from '../../core/host';

function family(over: Partial<HostCatalogFamily> & Pick<HostCatalogFamily, 'family' | 'title'>): HostCatalogFamily {
  return { sizes: [], ...over };
}

function nativeWith(families: HostCatalogFamily[], over: Partial<HostNativeState> = {}): HostNativeState {
  return {
    catalog: { families },
    installed: { models: [] },
    instances: [],
    jobs: [],
    ...over,
  };
}

function guard(over: Partial<MachineGuardState>): MachineGuardState {
  return {
    mode: 'normal',
    swapUsedMb: 700,
    powerW: null,
    presetCapGb: 16,
    reducedGb: 0,
    effectiveCapGb: 16,
    guardOn: true,
    thermalGuardOn: true,
    thermalLimitC: null,
    lastAction: '',
    at: null,
    ...over,
  };
}

test('generationLabel maps the Qwen4 catalog family to Qwen4', () => {
  assert.equal(generationLabel({ family: 'qwen4-35b-a3b', title: 'Qwen4 35B A3B', sizes: [] }), 'Qwen4');
});

test('generationLabel normalizes the Unsloth Qwen3.8 title', () => {
  assert.equal(generationLabel({ family: 'unsloth', title: 'Qwen3.8-Flash-Next (Unsloth)', sizes: [] }), 'Qwen3.8 Flash Next');
});

test('generationLabel keeps an unknown family title', () => {
  assert.equal(generationLabel({ family: 'swift', title: 'Swift', sizes: [] }), 'Swift');
});

test('same model name in two families stays two rows with distinct sources', () => {
  const shared = { id: 'q2_0', model: 'Q2_0', download_gb: 10, fit_gb: 10 };
  const generations = buildGenerations(nativeWith([
    family({ family: 'qwen', title: 'Qwen3.8-Flash-Next', sizes: [shared] }),
    family({ family: 'unsloth', title: 'Qwen3.8-Flash-Next (Unsloth)', sizes: [shared] }),
  ]), 20);
  const rows = generations.flatMap((generation) => generation.versions);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((row) => row.source).sort(), ['Unsloth', 'base']);
  assert.notEqual(rows[0].key, rows[1].key);
});

test('installed models outside the catalog land under Other installed', () => {
  const native = nativeWith(
    [family({ family: 'qwen', title: 'Qwen3.8-Flash-Next', sizes: [{ id: 'q2_0', model: 'Q2_0', download_gb: 10, fit_gb: 10 }] })],
    { installed: { models: [{ model: 'my-own-gguf', model_name: 'My GGUF', ready: true, diskGb: 6 }] } },
  );
  const generations = buildGenerations(native, 20);
  const other = generations.find((generation) => generation.id === 'other-installed');
  assert.ok(other);
  assert.equal(other.versions.length, 1);
  assert.equal(other.versions[0].id, 'my-own-gguf');
  assert.equal(other.versions[0].installed, true);
  assert.equal(other.versions[0].ready, true);
});

test('catalog fit_gb 16 with on_this_pc false maps to too-big', () => {
  const generations = buildGenerations(nativeWith([
    family({ family: 'qwen', title: 'Qwen3.8-Flash-Next', sizes: [{ id: 'q2_0', model: 'Q2_0', download_gb: 10, fit_gb: 16, on_this_pc: false }] }),
  ]), 20);
  assert.equal(generations[0].versions[0].fit, 'too-big');
});

test('catalog on_this_pc does-not-fit string maps to too-big even with a low fit_gb', () => {
  const generations = buildGenerations(nativeWith([
    family({
      family: 'qwen',
      title: 'Qwen3.8-Flash-Next',
      sizes: [
        { id: 'q2_0', model: 'Q2_0', download_gb: 10, fit_gb: 8, on_this_pc: 'does not fit' },
        { id: 'iq2_xs', model: 'IQ2_XS', download_gb: 10, fit_gb: 8, on_this_pc: 'Does not fit (older Control)' },
      ],
    }),
  ]), 20);
  assert.deepEqual(generations[0].versions.map((version) => version.fit), ['too-big', 'too-big']);
});

test('catalog rows derive installed, ready, instanceId, newest job, and needsNewerEngine', () => {
  const native = nativeWith([
    family({
      family: 'qwen',
      title: 'Qwen3.8-Flash-Next',
      sizes: [{ id: 'q2_0', model: 'Q2_0', about: 'Compact', download_gb: 10.5, fit_gb: 10, installed: true, needsNewerEngine: true }],
    }),
  ], {
    installed: { models: [{ model: 'q2_0', ready: true, diskGb: 10.5 }] },
    instances: [{ id: 'inst-1', model: 'q2_0', status: 'ready' }],
    jobs: [
      { id: 'old', model: 'q2_0', state: 'done', startedAt: '2026-12-13T10:00:00Z' },
      { id: 'new', model: 'q2_0', state: 'running', startedAt: '2026-12-13T11:00:00Z' },
      { id: 'other', model: 'other', state: 'running', startedAt: '2026-12-13T12:00:00Z' },
    ],
  });
  const row = buildGenerations(native, 20)[0].versions[0];
  assert.equal(row.installed, true);
  assert.equal(row.ready, true);
  assert.equal(row.instanceId, 'inst-1');
  assert.equal(row.job?.id, 'new');
  assert.equal(row.needsNewerEngine, true);
  assert.equal(row.about, 'Compact');
  assert.equal(row.downloadGb, 10.5);
});

test('fallback demo models build rows when native state is empty', () => {
  const generations = buildGenerations(null, 20, [
    { id: 'qwen4-8b', name: 'Qwen4-8B', family: 'Qwen4', quant: 'Q4_K_M', sizeGb: 5.1, context: 32_768, tps: 0, loaded: false, fit: 'fits', note: '' },
  ]);
  assert.equal(generations.length, 1);
  assert.equal(generations[0].versions[0].id, 'qwen4-8b');
  assert.equal(generations[0].versions[0].label, 'Qwen4-8B');
});

test('loadPolicy allows install auto-load on a healthy normal guard', () => {
  assert.deepEqual(loadPolicy(guard({ mode: 'normal', swapUsedMb: 700, reducedGb: 0 })), {
    autoLoad: true,
    manualAllowed: true,
    warning: null,
  });
});

test('loadPolicy disables auto-load and warns with swap at 1100 MB', () => {
  const policy = loadPolicy(guard({ mode: 'normal', swapUsedMb: 1100, reducedGb: 0 }));
  assert.equal(policy.autoLoad, false);
  assert.equal(policy.manualAllowed, true);
  assert.match(policy.warning ?? '', /1100|swap/i);
});

test('loadPolicy blocks manual load at 1600 MB swap', () => {
  const policy = loadPolicy(guard({ mode: 'normal', swapUsedMb: 1600, reducedGb: 0 }));
  assert.equal(policy.autoLoad, false);
  assert.equal(policy.manualAllowed, false);
});

test('loadPolicy disables auto-load in sport mode', () => {
  assert.equal(loadPolicy(guard({ mode: 'sport', swapUsedMb: 300, reducedGb: 0 })).autoLoad, false);
});

test('loadPolicy refuses loading when guard state is unavailable', () => {
  const policy = loadPolicy(null);
  assert.equal(policy.autoLoad, false);
  assert.equal(policy.manualAllowed, false);
});

test('loadPolicy disables auto-load when the guard reduced the cap', () => {
  assert.equal(loadPolicy(guard({ mode: 'normal', swapUsedMb: 300, reducedGb: 2 })).autoLoad, false);
});
