#!/usr/bin/env node
// Compares the default JavaScript path with the opt-in Blood sidecar across
// fixtures for all four Stage 1 modules. No model or engine is started.
import { existsSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { resolve } from 'node:path';
import { slotCacheMib } from '../server/slot-cache-policy.mjs';
import { parseEngineVersion, engineTooOld, markEngine, engineRefusal } from '../server/engine-version.mjs';
import { slotGb, engineFacts, chooseParallel } from '../server/native-parallel.mjs';
import { supportsMacMemory, formatPlanEnv, applyMacMemory } from '../server/mac-memory.mjs';

const ENV_KEYS = ['STRATA_BLOOD_MODULES', 'STRATA_BLOOD_BIN', 'STRATA_BLOOD_STRICT'];
const args = process.argv.slice(2);
const flags = args.filter(arg => arg.startsWith('-'));
const positional = args.filter(arg => !arg.startsWith('-'));
if (positional.length !== 1 || flags.some(flag => flag !== '--latency')) {
  console.error('usage: node app/host/blood-sidecar/compare.mjs <sidecar-binary> [--latency]');
  process.exit(2);
}
const binary = resolve(positional[0]);
if (!existsSync(binary)) {
  console.error(`sidecar binary not found: ${binary}`);
  process.exit(2);
}
const measureLatency = flags.includes('--latency');

function runInEnv(overrides, fn) {
  const saved = {};
  for (const key of ENV_KEYS) {
    saved[key] = process.env[key];
    if (key in overrides) process.env[key] = overrides[key];
    else delete process.env[key];
  }
  try {
    return { ok: true, value: fn() };
  } catch (error) {
    return { ok: false, error: `${error?.name || 'Error'}: ${error?.message || String(error)}` };
  } finally {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
}

const JS_ENV = {};
const BLOOD_ENV = { STRATA_BLOOD_MODULES: 'all', STRATA_BLOOD_BIN: binary, STRATA_BLOOD_STRICT: '1' };
const fixtures = [];
const add = (module, label, fn) => fixtures.push({ module, label, fn });

// slot-cache
for (const input of [
  {}, { parallel: 1, ramGb: 24 }, { parallel: 1, ramGb: 47.9 }, { parallel: 1, ramGb: 48 },
  { parallel: 2, ramGb: 64 }, { parallel: 1, ramGb: 24, configured: 0 },
  { parallel: 1, ramGb: 24, configured: 512.9 }, { parallel: 2, ramGb: 64, configured: 1024 },
  { parallel: 1, ramGb: '48' }, { parallel: 1, ramGb: NaN }, { parallel: 1, ramGb: 12 },
  { parallel: 1, ramGb: 24, configured: -1 }, { parallel: 1, ramGb: 24, configured: null },
  { parallel: 1, ramGb: 24, configured: '256' }, { parallel: 1, ramGb: 24, configured: Infinity },
]) add('slot-cache', `mib ${JSON.stringify(input)}`, () => slotCacheMib(input));

// engine-version
for (const value of [null, '', '0.1.74', 'v0.1.74', '  v0.1.74 (abc)', '0.1.74.1', '0.1.74.1.2', 'junk', '1', ' 2.3.4-beta', undefined]) {
  add('engine-version', `parse ${JSON.stringify(value)}`, () => parseEngineVersion(value));
}
for (const [installed, minimum, source] of [
  ['0.1.74', '0.1.75'], ['0.1.74', '0.1.74'], ['0.1.75', '0.1.74'], ['0.1.74', '0.1.74.1'],
  ['0.1.74.1', '0.1.74'], ['', '0.1'], ['0.1', ''], ['junk', '0.1'], ['0.1', 'junk'],
  [null, null], ['v0.1.74', '0.1.75', 'local'], ['0.1.74', '0.1.75', 'catalog'], [0.1, 0.2],
]) add('engine-version', `too-old ${JSON.stringify([installed, minimum, source])}`, () => engineTooOld(installed, minimum, source));

const catalog = {
  families: [
    { id: 'f1', name: 'Family One', sizes: [
      { id: 'a', model: 'Alpha', engine_min: '0.1.75', note: 'keep' },
      { id: 'b', model: 'Beta', engine_min: '0.1.74', engine_has_program: false },
      { id: 'c', model: 'Gamma' },
    ] },
    { id: 'f2', sizes: [ { id: 'd', model: 'Delta', engine_min: '0.1.74.1' } ] },
  ],
};
const engines = [
  null,
  { version: '0.1.74', source: 'catalog' },
  { version: '0.1.74', source: 'local' },
  { version: '0.1.75', source: 'catalog' },
  { version: 'v0.1.73.9', source: 'catalog' },
  { version: null, source: 'catalog' },
  { version: 0.175, source: 'catalog' },
];
for (const engine of engines) {
  const label = JSON.stringify(engine);
  add('engine-version', `mark ${label}`, () => markEngine(catalog, engine));
  for (const modelId of ['a', 'b', 'c', 'd', 'missing', null]) {
    add('engine-version', `refusal ${modelId} ${label}`, () => engineRefusal(markEngine(catalog, engine), modelId, engine));
  }
}
add('engine-version', 'mark empty families', () => markEngine({ families: [] }, null));
add('engine-version', 'mark no catalog', () => markEngine(null, null));
add('engine-version', 'refusal no catalog', () => engineRefusal(null, 'a', null));

// parallel
for (const input of [
  {}, { context: 32768, family: 'flash', kv: 'int8' }, { context: 65536, family: 'q36', kv: 'q4_0' },
  { context: 0 }, { context: 131072, family: 'q36', kv: 'q4_0' }, { context: 8192, family: 'other', kv: 'other' },
  { context: -1, family: 'q36' }, { context: '32768', family: 'q36', kv: 'q4_0' }, { context: 32768, family: 'q36', kv: 'q4_0' },
]) add('parallel', `slot-gb ${JSON.stringify(input)}`, () => slotGb(input));

const factsConfigs = [
  {}, { args: ['--model', 'm.gguf'], model_name: 'm.gguf' },
  { args: ['--max-context', '65536', '--kv', 'q4_0', '--mtp', '--batch-mtp'], gpu: 0, model_name: 'm.gguf' },
  { args: ['--context', '32768', '--kv-type', 'q4', '--batch', '3'], gpu: [0, 1], model_name: 'Qwen3.6-35B-A3B' },
  { args: ['--max-context', '32768'], max_context: 65536, context: 8192, gpu: '1', model_name: 'qwen36' },
  { args: ['--max-context', '32768', '--mtp'], mtp: false, gpu: null },
  { args: ['--max-context', '0'], max_context: 65536, gpu: 0 },
];
for (const config of factsConfigs) add('parallel', `engine-facts ${JSON.stringify(config)}`, () => engineFacts(config));

const cfg = (context, extra = {}) => ({ args: ['--max-context', String(context), '--mtp', '/m', '--spec', '4'], gpu: 0, ...extra });
const hw = (gb, n = 1) => ({ gpus: Array.from({ length: n }, (_, i) => ({ index: i, vram_gb: gb })) });
const chooseInputs = [
  ['no hardware', { config: cfg(32768) }],
  ['no config', {}],
  ...[12, 16, 20, 24, 32, 48, 72].map(gb => [`one card ${gb}`, { config: cfg(32768), hardware: hw(gb) }]),
  ...[24, 32, 48].map(gb => [`one card ${gb} 64k`, { config: cfg(65536), hardware: hw(gb) }]),
  ['two cards 24+24', { config: cfg(32768, { gpu: [0, 1] }), hardware: hw(24, 2) }],
  ['two cards 48+48 128k', { config: cfg(131072, { gpu: [0, 1] }), hardware: hw(48, 2) }],
  ['explicit 6', { config: cfg(32768), values: { parallel: 6 }, hardware: hw(8) }],
  ['explicit 1', { config: cfg(32768), values: { parallel: 1 }, hardware: hw(24) }],
  ['saved 3', { config: cfg(32768, { parallel: 3 }), hardware: hw(12) }],
  ['explicit batch', { config: cfg(32768, { args: ['--max-context', '32768', '--batch', '3'] }), hardware: hw(24) }],
  ['explicit 2 batchMtp', { config: cfg(32768), values: { parallel: 2, batchMtp: true }, hardware: hw(12) }],
  ['batchMtp false', { config: cfg(32768), values: { batchMtp: false }, hardware: hw(72) }],
  ['batchMtp true small', { config: cfg(32768), values: { batchMtp: true }, hardware: hw(20) }],
  ['batchMtp true split', { config: cfg(32768, { gpu: [0, 1] }), values: { batchMtp: true }, hardware: hw(72, 2) }],
  ['no mtp', { config: { args: ['--max-context', '32768'], gpu: 0 }, hardware: hw(72) }],
  ['already batch-mtp', { config: { args: ['--max-context', '32768', '--mtp', '/m', '--batch-mtp'], gpu: 0 }, hardware: hw(72) }],
  ['dflash2 named', { config: cfg(32768), hardware: hw(24), drafter: 'dflash2' }],
  ['dflash2 drafting', { config: cfg(32768, { drafting: 'dflash2' }), hardware: hw(24) }],
  ['dflash2 chosen', { config: cfg(32768), values: { parallel: 2 }, hardware: hw(24), drafter: 'dflash2' }],
  ['zero vram card', { config: cfg(32768), hardware: { gpus: [{ index: 0, vram_gb: 0 }] } }],
  ['requested 6', { config: cfg(32768), hardware: hw(48), requested: 6 }],
];
for (const [label, input] of chooseInputs) add('parallel', `choose ${label}`, () => chooseParallel(input));

// mac-memory
for (const input of [
  { platform: 'darwin', arch: 'arm64', ramGb: 16 }, { platform: 'darwin', arch: 'arm64', ramGb: 15.9 },
  { platform: 'darwin', arch: 'arm64', ramGb: 32 }, { platform: 'darwin', arch: 'arm64', ramGb: 15 },
  { platform: 'darwin', arch: 'x64', ramGb: 32 }, { platform: 'linux', arch: 'arm64', ramGb: 32 },
  { platform: 'darwin', arch: 'arm64', ramGb: '16' }, { platform: 'darwin', arch: 'arm64', ramGb: Infinity },
  { platform: 'darwin', arch: 'arm64', ramGb: NaN }, {},
]) add('mac-memory', `supports ${JSON.stringify(input)}`, () => supportsMacMemory(input));
for (const keep of [5, 8, 7, 5.25, 9.95, 0.15, 0.45, 0.85, 0.95, 2.95, 0.04, -0.04, -1.25, 0, 1e-7, 5.05, 5.15, 1.05, 1e15]) {
  for (const arena of [null, undefined, 0, 8, 5.25, -1.25]) {
    const plan = { keep_free_gb: keep, arena_gb: arena };
    add('mac-memory', `format-env ${JSON.stringify(plan)}`, () => formatPlanEnv(plan));
  }
}
const plan = { mode: 'max', target_resident_gb: 12, keep_free_gb: 5, arena_gb: null, system_floor_gb: 5 };
const applyConfigs = [
  {},
  { args: ['--native', 'model.gguf'], env: { KEEP: '1', STRATA_METAL_ARENA_GB: '99' }, port: 18500 },
  { args: ['--max-context', '131072', '--vision', 'on'], env: null },
  { args: ['--ctx-size', '8192'], env: {} },
  { args: ['-c', '8192'], env: {} },
  { args: ['--vision', 'off'], env: {} },
];
const applyPlans = [
  plan,
  { ...plan, arena_gb: 8 },
  { ...plan, arena_gb: undefined },
  { ...plan, mode: 'safe', target_resident_gb: 10, keep_free_gb: 7.25, system_floor_gb: 6.5, arena_gb: 8.5 },
  { ...plan, context_tokens: 32768, vision: false },
  { ...plan, context_tokens: 32768, vision: true },
  { ...plan, context_tokens: 0, vision: false },
  { ...plan, context_tokens: '32768', vision: false },
  { ...plan, context_tokens: 32768.5, vision: false },
  { ...plan, context_tokens: -1, vision: false },
];
for (const config of applyConfigs) for (const p of applyPlans) {
  add('mac-memory', `apply ${JSON.stringify(config)} ${JSON.stringify(p)}`, () => applyMacMemory(config, p, { at: '2026-11-29T00:00:00.000Z' }));
}

const counts = { 'slot-cache': 0, 'engine-version': 0, parallel: 0, 'mac-memory': 0 };
let failures = 0;
for (const fixture of fixtures) {
  counts[fixture.module] += 1;
  const js = runInEnv(JS_ENV, fixture.fn);
  const blood = runInEnv(BLOOD_ENV, fixture.fn);
  const same = js.ok === blood.ok && (js.ok
    ? isDeepStrictEqual(js.value, blood.value) && JSON.stringify(js.value) === JSON.stringify(blood.value)
    : js.error === blood.error);
  if (!same) {
    failures += 1;
    console.error(`MISMATCH ${fixture.module}: ${fixture.label}`);
    console.error(`  js:    ${js.ok ? JSON.stringify(js.value) : js.error}`);
    console.error(`  blood: ${blood.ok ? JSON.stringify(blood.value) : blood.error}`);
  }
}
if (failures) {
  console.error(`FAILED: ${failures} of ${fixtures.length} fixtures did not match`);
  process.exit(1);
}
const moduleSummary = Object.entries(counts).map(([name, count]) => `${name}=${count}`).join(', ');
console.log(`PASS: ${fixtures.length} fixtures matched (${moduleSummary})`);

if (measureLatency) {
  const latencyCases = [
    ['slot-cache', 'slotCacheMib 48 GB', () => slotCacheMib({ parallel: 1, ramGb: 48 })],
    ['engine-version', 'parseEngineVersion', () => parseEngineVersion('v0.1.74')],
    ['parallel', 'slotGb 32k q36', () => slotGb({ context: 32768, family: 'q36', kv: 'q4_0' })],
    ['parallel', 'chooseParallel 24 GB', () => chooseParallel({ config: cfg(32768), hardware: hw(24) })],
    ['mac-memory', 'supportsMacMemory', () => supportsMacMemory({ platform: 'darwin', arch: 'arm64', ramGb: 32 })],
    ['mac-memory', 'formatPlanEnv', () => formatPlanEnv({ keep_free_gb: 5.25, arena_gb: 8.5 })],
    ['mac-memory', 'applyMacMemory', () => applyMacMemory({ args: ['--native', 'm.gguf'], env: {} }, plan, { at: '2026-11-29T00:00:00.000Z' })],
  ];
  const iterations = 25;
  const percentile = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))];
  const measure = (env, fn) => {
    for (let i = 0; i < 2; i += 1) runInEnv(env, fn);
    const times = [];
    for (let i = 0; i < iterations; i += 1) {
      const start = process.hrtime.bigint();
      runInEnv(env, fn);
      times.push(Number(process.hrtime.bigint() - start) / 1e6);
    }
    times.sort((a, b) => a - b);
    return { median: percentile(times, 0.5), p95: percentile(times, 0.95) };
  };
  console.log(`\nLatency (${iterations} runs each; median / p95 ms; process spawn included for Blood):`);
  console.log('module           case                     JS median   JS p95   Blood median  Blood p95');
  for (const [module, label, fn] of latencyCases) {
    const js = measure(JS_ENV, fn);
    const blood = measure(BLOOD_ENV, fn);
    console.log(`${module.padEnd(16)} ${label.padEnd(24)} ${js.median.toFixed(4).padStart(9)} ${js.p95.toFixed(4).padStart(8)} ${blood.median.toFixed(4).padStart(12)} ${blood.p95.toFixed(4).padStart(10)}`);
  }
}
