// Opt-in Blood sidecar tests: default path stays JavaScript; opted-in path must match it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bloodEnabled, resetBloodSidecarForTests } from '../server/blood-sidecar.mjs';
import { slotCacheMib } from '../server/slot-cache-policy.mjs';
import { parseEngineVersion, engineTooOld, lacksProgram, markEngine, engineRefusal } from '../server/engine-version.mjs';
import { slotGb, engineFacts, chooseParallel, applyParallel, withoutParallel, FALLBACK_NOTE } from '../server/native-parallel.mjs';

const sidecarRoot = fileURLToPath(new URL('../blood-sidecar/', import.meta.url));
let built = null;
let tempDir = null;

function bloodCompiler() {
  const local = join(homedir(), '.blood', 'bin', 'blood');
  if (existsSync(local)) return local;
  const found = spawnSync('blood', ['--version'], { encoding: 'utf8' });
  return found.status === 0 ? 'blood' : null;
}

function sidecarBinary() {
  if (built !== null) return built;
  const supplied = process.env.STRATA_BLOOD_BIN;
  if (supplied && existsSync(supplied)) return (built = supplied);
  const compiler = bloodCompiler();
  if (!compiler) return (built = null);
  tempDir = mkdtempSync(join(tmpdir(), 'strats-blood-sidecar-'));
  const out = join(tempDir, process.platform === 'win32' ? 'strats-blood-sidecar.exe' : 'strats-blood-sidecar');
  const run = spawnSync(compiler, ['build', '-o', out], { cwd: sidecarRoot, encoding: 'utf8', timeout: 120000 });
  if (run.status !== 0 || !existsSync(out)) {
    console.error(`blood-sidecar tests cannot build sidecar: ${run.stderr || run.stdout}`);
    return (built = null);
  }
  return (built = out);
}

test.after(() => {
  if (tempDir) rmSync(tempDir, { recursive: true, force: true });
});

function envFor(modules, extra = {}) {
  const env = { ...process.env };
  delete env.STRATA_BLOOD_MODULES;
  delete env.STRATA_BLOOD_BIN;
  delete env.STRATA_BLOOD_STRICT;
  if (modules !== undefined) env.STRATA_BLOOD_MODULES = modules;
  return { ...env, ...extra };
}

function withEnv(env, fn) {
  const saved = {};
  for (const key of ['STRATA_BLOOD_MODULES', 'STRATA_BLOOD_BIN', 'STRATA_BLOOD_STRICT']) {
    saved[key] = process.env[key];
    if (key in env) process.env[key] = env[key]; else delete process.env[key];
  }
  try {
    return fn();
  } finally {
    for (const key of ['STRATA_BLOOD_MODULES', 'STRATA_BLOOD_BIN', 'STRATA_BLOOD_STRICT']) {
      if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
    }
  }
}

test('bloodEnabled reads module list and rejects empty/unset', () => {
  assert.equal(bloodEnabled('slot-cache', {}), false);
  assert.equal(bloodEnabled('slot-cache', { STRATA_BLOOD_MODULES: '' }), false);
  assert.equal(bloodEnabled('slot-cache', { STRATA_BLOOD_MODULES: ' , ' }), false);
  assert.equal(bloodEnabled('slot-cache', { STRATA_BLOOD_MODULES: 'slot-cache' }), true);
  assert.equal(bloodEnabled('engine-version', { STRATA_BLOOD_MODULES: ' slot-cache , engine-version ' }), true);
  assert.equal(bloodEnabled('parallel', { STRATA_BLOOD_MODULES: 'slot-cache' }), false);
  assert.equal(bloodEnabled('parallel', { STRATA_BLOOD_MODULES: 'all' }), true);
});

test('disabled slotCacheMib is JavaScript and ignores an invalid binary path', () => {
  const env = envFor(undefined, { STRATA_BLOOD_BIN: '/definitely/missing/blood-sidecar' });
  withEnv(env, () => {
    assert.equal(slotCacheMib({ parallel: 1, ramGb: 32 }), 2048);
    assert.equal(slotCacheMib({ parallel: 2, ramGb: 64 }), 0);
    assert.equal(slotCacheMib(), 0);
  });
});

function slotCacheCases() {
  return [
    [{ parallel: 1, ramGb: 16 }, 0],
    [{ parallel: 1, ramGb: 23.9 }, 0],
    [{ parallel: 1, ramGb: 24 }, 2048],
    [{ parallel: 1, ramGb: 32 }, 2048],
    [{ parallel: undefined, ramGb: 32 }, 2048],
    [{ parallel: 1, ramGb: 48 }, 4096],
    [{ parallel: 1, ramGb: 128 }, 4096],
    [{ parallel: 2, ramGb: 64 }, 0],
    [{ parallel: 4, ramGb: 64 }, 0],
    [{ parallel: 1, ramGb: undefined }, 0],
    [{ parallel: 1, ramGb: null }, 0],
    [{ parallel: 1, ramGb: 0 }, 0],
    [{ parallel: 1, ramGb: NaN }, 0],
    [{ parallel: 1, ramGb: 'x' }, 0],
    [{ parallel: '2', ramGb: 64 }, 0],
    [{ parallel: 1, ramGb: 32.9 }, 2048],
    [{ parallel: 1, ramGb: 64, configured: 0 }, 0],
    [{ parallel: 1, ramGb: 16, configured: 1024 }, 1024],
    [{ parallel: 2, ramGb: 64, configured: 512 }, 512],
    [{ parallel: 1, ramGb: 64, configured: 'junk' }, 0],
    [{ parallel: 1, ramGb: 64, configured: -5 }, 0],
    [{ parallel: 1, ramGb: 64, configured: '600' }, 600],
    [{ parallel: 1, ramGb: 64, configured: Infinity }, 0],
    [{}, 0],
  ];
}

test('opt-in slot-cache matches JavaScript exactly', (t) => {
  const binary = sidecarBinary();
  if (!binary) return t.skip('Blood compiler/binary unavailable');
  for (const [input, expected] of slotCacheCases()) {
    const js = withEnv(envFor(undefined), () => slotCacheMib(input));
    assert.deepEqual(js, expected, `JS ${JSON.stringify(input)}`);
    resetBloodSidecarForTests();
    const blood = withEnv(envFor('slot-cache', { STRATA_BLOOD_BIN: binary, STRATA_BLOOD_STRICT: '1' }), () => slotCacheMib(input));
    assert.deepEqual(blood, js, `Blood ${JSON.stringify(input)}`);
  }
});

test('missing binary falls back to JavaScript unless strict', () => {
  const env = envFor('slot-cache', { STRATA_BLOOD_BIN: '/definitely/missing/blood-sidecar' });
  withEnv(env, () => {
    resetBloodSidecarForTests();
    assert.equal(slotCacheMib({ parallel: 1, ramGb: 32 }), 2048);
    process.env.STRATA_BLOOD_STRICT = '1';
    assert.throws(() => slotCacheMib({ parallel: 1, ramGb: 32 }), /Blood sidecar slot-cache\.mib failed/);
  });
});

test('sidecar protocol errors exit 2 with JSON and no success output', (t) => {
  const binary = sidecarBinary();
  if (!binary) return t.skip('Blood compiler/binary unavailable');
  for (const [args, input, needle] of [
    [[], '', /usage/],
    [['no-such-command'], '{}', /unknown command/],
    [['slot-cache.mib'], 'not json', /invalid input/],
  ]) {
    const run = spawnSync(binary, args, { input, encoding: 'utf8', timeout: 5000 });
    assert.equal(run.status, 2, `${args.join(' ')} status`);
    assert.equal(run.stderr, '', `${args.join(' ')} stderr`);
    const parsed = JSON.parse(run.stdout);
    assert.equal(parsed.ok, false);
    assert.match(parsed.error, needle);
  }
  const good = spawnSync(binary, ['slot-cache.mib'], {
    input: JSON.stringify({ multi_slot: false, ram_valid: true, ram_gb: 32, has_configured: false, configured_valid: false, configured: 0 }),
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.equal(good.status, 0);
  assert.deepEqual(JSON.parse(good.stdout), { ok: true, result: 2048 });
});


function engineCatalog() {
  return {
    topExtra: 'keep',
    families: [
      { id: 'gyro', extraFamily: 1, sizes: [
        { id: 'gyro-s', model: 'Gyro S', engine_min: '0.1.45.1', engine_has_program: true, extraSize: 'a' },
        { id: 'gyro-m', model: 'Gyro M', engine_min: '0.1.45', engine_has_program: true },
      ] },
      { id: 'qwen4', sizes: [
        { id: 'qwen4-35b-a3b-compact', model: 'Qwen4 Compact', engine_min: '0.2.30', engine_has_program: false, extraSize: 'b' },
        { id: 'qwen4-plain', model: 'Qwen4 Plain', engine_min: '0.2.30', engine_has_program: null },
      ] },
    ],
  };
}

test('enabled engine-version calls the sidecar and strict failures throw', () => {
  const env = envFor('engine-version', { STRATA_BLOOD_BIN: '/definitely/missing/blood-sidecar', STRATA_BLOOD_STRICT: '1' });
  withEnv(env, () => {
    resetBloodSidecarForTests();
    assert.throws(() => parseEngineVersion('0.1.2'), /Blood sidecar engine-version\.parse failed/);
    assert.throws(() => engineTooOld('0.1.45', '0.1.45.1'), /Blood sidecar engine-version\.too-old failed/);
    assert.throws(() => markEngine(engineCatalog(), { version: '0.1.45', source: 'feed' }), /Blood sidecar engine-version\.evaluate failed/);
    assert.throws(() => engineRefusal(engineCatalog(), 'gyro-s', { version: '0.1.45' }), /Blood sidecar engine-version\.refusal failed/);
  });
});

test('opt-in engine-version matches JavaScript across version and catalog fixtures', (t) => {
  const binary = sidecarBinary();
  if (!binary) return t.skip('Blood compiler/binary unavailable');
  const parseCases = ['0.1.74', 'v1.2.3', '1.2.3.4.5', '1.', '1..2', '', 'abc', ' \t0.2.30', '  v9.9', '1.2.x', null, undefined, 42];
  for (const value of parseCases) {
    const js = withEnv(envFor(undefined), () => parseEngineVersion(value));
    const blood = withEnv(envFor('engine-version', { STRATA_BLOOD_BIN: binary, STRATA_BLOOD_STRICT: '1' }), () => parseEngineVersion(value));
    assert.deepEqual(blood, js, `parse ${JSON.stringify(value)}`);
  }
  const compareCases = [
    ['0.1.45', '0.1.45.1', 'feed'],
    ['0.1.46', '0.1.45.1', 'feed'],
    ['0.1.45', '0.1.45.1', 'local'],
    ['0.1.45.4', '0.1.45', null],
    ['', '1.0', null],
    ['1.0', '', null],
    ['1.0', null, null],
    ['1.0', 'not a version', null],
    [null, '1.0', null],
  ];
  for (const args of compareCases) {
    const js = withEnv(envFor(undefined), () => engineTooOld(...args));
    const blood = withEnv(envFor('engine-version', { STRATA_BLOOD_BIN: binary, STRATA_BLOOD_STRICT: '1' }), () => engineTooOld(...args));
    assert.deepEqual(blood, js, `too-old ${JSON.stringify(args)}`);
  }
  const catalog = engineCatalog();
  const engines = [
    { version: '0.1.45', source: 'feed' },
    { version: '0.2.30', source: 'feed' },
    { version: '0.1.45', source: 'local' },
    { version: null, source: null },
    {},
    null,
  ];
  for (const engine of engines) {
    const jsMark = withEnv(envFor(undefined), () => markEngine(catalog, engine));
    const bloodMark = withEnv(envFor('engine-version', { STRATA_BLOOD_BIN: binary, STRATA_BLOOD_STRICT: '1' }), () => markEngine(catalog, engine));
    assert.deepEqual(bloodMark, jsMark, `markEngine ${JSON.stringify(engine)}`);
    assert.equal(JSON.stringify(bloodMark), JSON.stringify(jsMark), `markEngine order ${JSON.stringify(engine)}`);
    for (const id of ['gyro-s', 'gyro-m', 'qwen4-35b-a3b-compact', 'qwen4-plain', 'missing']) {
      const jsRefusal = withEnv(envFor(undefined), () => engineRefusal(jsMark, id, engine));
      const bloodRefusal = withEnv(envFor('engine-version', { STRATA_BLOOD_BIN: binary, STRATA_BLOOD_STRICT: '1' }), () => engineRefusal(bloodMark, id, engine));
      assert.equal(bloodRefusal, jsRefusal, `refusal ${id} ${JSON.stringify(engine)}`);
    }
  }
  for (const [cat, id] of [[null, 'x'], [{ families: [] }, 'x'], [undefined, 'x']]) {
    const js = withEnv(envFor(undefined), () => engineRefusal(cat, id, { version: '0.1' }));
    const blood = withEnv(envFor('engine-version', { STRATA_BLOOD_BIN: binary, STRATA_BLOOD_STRICT: '1' }), () => engineRefusal(cat, id, { version: '0.1' }));
    assert.equal(blood, js);
  }
  assert.equal(lacksProgram({ engine_has_program: false }), true);
  assert.equal(lacksProgram(null), false);
  const unicodeCatalog = { families: [{ id: 'f', sizes: [{ id: 'café', model: 'Café 模型', engine_min: '9.0', engine_has_program: true }] }] };
  const jsUnicode = withEnv(envFor(undefined), () => engineRefusal(markEngine(unicodeCatalog, { version: '1.0' }), 'café', { version: '1.0' }));
  const bloodUnicode = withEnv(envFor('engine-version', { STRATA_BLOOD_BIN: binary, STRATA_BLOOD_STRICT: '1' }), () => engineRefusal(markEngine(unicodeCatalog, { version: '1.0' }), 'café', { version: '1.0' }));
  assert.equal(bloodUnicode, jsUnicode);
  assert.match(bloodUnicode, /Café 模型/);
});


test('disabled parallel is JavaScript and ignores an invalid binary path', () => {
  const env = envFor(undefined, { STRATA_BLOOD_BIN: '/definitely/missing/blood-sidecar' });
  withEnv(env, () => {
    assert.equal(slotGb({ context: 32768 }), 0.9957536);
    assert.deepEqual(engineFacts({ args: ['--max-context', '32768'] }), {
      args: ['--max-context', '32768'], context: 32768, kv: 'int8', family: 'flash', gpus: [0], mtp: false, batchMtp: false, explicitBatch: false,
    });
    assert.deepEqual(chooseParallel({ config: { args: ['--max-context', '32768', '--mtp'] }, hardware: { gpus: [{ index: 0, vram_gb: 24 }] } }), {
      slots: 3, batchMtp: true, explicit: false, requested: 4,
      note: 'Your graphics card has room for 3 requests at once with this context size, so Strata set that. A smaller context size leaves room for more.',
      slotGb: 0.9957536,
    });
  });
});

test('enabled parallel strict failures throw for every command', () => {
  const env = envFor('parallel', { STRATA_BLOOD_BIN: '/definitely/missing/blood-sidecar', STRATA_BLOOD_STRICT: '1' });
  withEnv(env, () => {
    resetBloodSidecarForTests();
    assert.throws(() => slotGb({ context: 32768 }), /Blood sidecar parallel\.slot-gb failed/);
    assert.throws(() => engineFacts({}), /Blood sidecar parallel\.engine-facts failed/);
    assert.throws(() => chooseParallel({}), /Blood sidecar parallel\.choose failed/);
  });
});

function slotGbCases() {
  return [
    [{ context: 32768 }],
    [{ context: 32768, kv: 'q4_0' }],
    [{ context: 32768, family: 'q36' }],
    [{ context: 32768, family: 'q36', kv: 'q4_0' }],
    [{ context: 65536, kv: 'int8', family: 'flash' }],
    [{ context: 131072, kv: 'q4_0', family: 'flash' }],
    [{ context: '32768' }],
    [{ context: 0 }],
    [{ context: -1 }],
    [{ context: null }],
    [{ context: undefined }],
    [{ context: NaN }],
    [{ context: 32768, family: 'other', kv: 'other' }],
    [{ context: 1.5, family: 'q36' }],
    [{ context: Infinity }],
    [{}],
  ];
}

test('opt-in parallel slot-gb matches JavaScript across fixtures', (t) => {
  const binary = sidecarBinary();
  if (!binary) return t.skip('Blood compiler/binary unavailable');
  for (const [input] of slotGbCases()) {
    const js = withEnv(envFor(undefined), () => slotGb(input));
    const blood = withEnv(envFor('parallel', { STRATA_BLOOD_BIN: binary, STRATA_BLOOD_STRICT: '1' }), () => slotGb(input));
    assert.deepEqual(blood, js, `slotGb ${JSON.stringify(input)}`);
  }
});

function factsCases() {
  return [
    {},
    { args: ['--max-context', '65536', '--kv', 'q4_0', '--mtp'] },
    { args: ['--max-context', '32768', '--context', '8192'] },
    { args: ['--context', '8192'] },
    { args: ['--kv-type', 'Q4_0'] },
    { args: ['--kv', 'q4_0', '--kv-type', 'int8'] },
    { args: ['--batch-mtp', '--slots'], mtp: false },
    { args: ['--batch'], mtp: true },
    { args: ['--mtp'], mtp: false },
    { args: ['--mtp'], mtp: null },
    { args: ['--max-context', 32768, '--kv', 5, '--mtp'], mtp: 'yes' },
    { args: 'not-an-array' },
    { model_name: 'Qwen3.6-35B-A3B' },
    { model_name: 'qwen36' },
    { model_name: 'Qwen3.6' },
    { model_name: 'something 35B-A3B' },
    { model_name: 'QWEN36', args: ['--max-context', '128'] },
    { model_name: 42 },
    { max_context: '32768' },
    { max_context: 0, context: 8192 },
    { max_context: -5 },
    { max_context: Infinity },
    { context: 'NaN' },
    { gpu: null },
    { gpu: undefined },
    { gpu: 1 },
    { gpu: '1' },
    { gpu: [0, 1] },
    { gpu: [-2, 3.5] },
    { gpu: [-0] },
    { args: [], context: 32768, kv: 'int8', family: 'flash', gpus: [0], mtp: false, batchMtp: false, explicitBatch: false },
  ];
}

test('opt-in parallel engine-facts matches JavaScript across fixtures and key order', (t) => {
  const binary = sidecarBinary();
  if (!binary) return t.skip('Blood compiler/binary unavailable');
  for (const config of factsCases()) {
    const js = withEnv(envFor(undefined), () => engineFacts(config));
    const blood = withEnv(envFor('parallel', { STRATA_BLOOD_BIN: binary, STRATA_BLOOD_STRICT: '1' }), () => engineFacts(config));
    assert.deepEqual(blood, js, `facts ${JSON.stringify(config)}`);
    assert.equal(JSON.stringify(blood), JSON.stringify(js), `facts order ${JSON.stringify(config)}`);
  }
});

function chooseCases() {
  const hw = (gb, n = 1, extra = {}) => ({ gpus: Array.from({ length: n }, (_, i) => ({ index: i, vram_gb: gb })), ...extra });
  const cfg = (context, extra = {}) => ({ args: ['--max-context', String(context), '--mtp', '/m', '--spec', '4'], gpu: 0, ...extra });
  const cases = [
    [{ config: {}, values: {}, hardware: hw(12) }],
    [{ config: {}, values: {}, hardware: hw(24) }],
    [{ config: {}, values: {}, hardware: hw(72) }],
    [{ config: {}, values: {}, hardware: hw(8) }],
    [{ config: cfg(32768), values: {}, hardware: hw(12) }],
    [{ config: cfg(32768), values: {}, hardware: hw(16) }],
    [{ config: cfg(32768), values: {}, hardware: hw(20) }],
    [{ config: cfg(32768), values: {}, hardware: hw(24) }],
    [{ config: cfg(32768), values: {}, hardware: hw(32) }],
    [{ config: cfg(65536), values: {}, hardware: hw(24) }],
    [{ config: cfg(65536, { gpu: [0, 1] }), values: {}, hardware: hw(24, 2) }],
    [{ config: cfg(32768), values: {}, hardware: null }],
    [{ config: cfg(32768), values: {}, hardware: undefined }],
    [{ config: cfg(32768), values: {}, hardware: { gpus: [] } }],
    [{ config: cfg(32768), values: {}, hardware: { gpus: [{ index: 2, vram_gb: 80 }] } }],
    [{ config: cfg(32768), values: {}, hardware: { gpus: [{ index: 0, vram_gb: 0 }, { index: 0, vram_gb: -1 }, { index: 0, vram_gb: null }, { index: 0, vram_gb: 'junk' }, { index: 0, vram_gb: Infinity }] } }],
    [{ config: cfg(32768), values: {}, hardware: { gpus: [{ index: 0, vram_gb: '24' }, { index: 0, vram_gb: 24 }, { index: 1, vram_gb: 99 }] } }],
    [{ config: cfg(32768, { gpu: [0, 1] }), values: {}, hardware: hw(12, 2) }],
    [{ config: cfg(32768), values: {}, hardware: hw(12), requested: 1 }],
    [{ config: cfg(32768), values: {}, hardware: hw(24), requested: 2 }],
    [{ config: cfg(32768), values: {}, hardware: hw(72), requested: 8 }],
    [{ config: cfg(32768), values: {}, hardware: hw(72), requested: 0 }],
    [{ config: cfg(32768), values: { parallel: 6 }, hardware: hw(8) }],
    [{ config: cfg(32768), values: { parallel: 1 }, hardware: hw(24) }],
    [{ config: cfg(32768, { parallel: 3 }), values: {}, hardware: hw(24) }],
    [{ config: cfg(32768, { parallel: 2 }), values: { parallel: 6 }, hardware: hw(24) }],
    [{ config: cfg(32768, { parallel: null }), values: { parallel: undefined }, hardware: hw(24) }],
    [{ config: cfg(32768), values: { parallel: 0.25 }, hardware: hw(24) }],
    [{ config: cfg(32768), values: { parallel: -3 }, hardware: hw(24) }],
    [{ config: cfg(32768), values: { parallel: 1024.9 }, hardware: hw(24) }],
    [{ config: cfg(32768), values: { parallel: 5000 }, hardware: hw(24) }],
    [{ config: cfg(32768), values: { parallel: '4' }, hardware: hw(24) }],
    [{ config: cfg(32768), values: { parallel: NaN }, hardware: hw(24) }],
    [{ config: cfg(32768), values: { parallel: Infinity }, hardware: hw(24) }],
    [{ config: cfg(32768), values: { parallel: null }, hardware: hw(24) }],
    [{ config: cfg(32768, { args: ['--max-context', '32768', '--mtp', '/m', '--batch', '3'] }), values: {}, hardware: hw(24) }],
    [{ config: cfg(32768, { args: ['--max-context', '32768', '--mtp', '/m', '--slots', '3'] }), values: {}, hardware: hw(24) }],
    [{ config: cfg(32768, { args: ['--max-context', '32768', '--mtp', '/m', '--batch-mtp'] }), values: {}, hardware: hw(72) }],
    [{ config: cfg(32768), values: { drafting: 'dflash2' }, hardware: hw(72) }],
    [{ config: cfg(32768, { drafting: 'dflash2' }), values: {}, hardware: hw(72) }],
    [{ config: cfg(32768), values: { drafting: 'mtp' }, hardware: hw(72) }],
    [{ config: cfg(32768), values: { drafting: 'dflash2', parallel: 3 }, hardware: hw(72) }],
    [{ config: cfg(32768, { drafting: 'dflash2', parallel: 4 }), values: {}, hardware: hw(72) }],
    [{ config: cfg(32768), values: {}, drafter: 'dflash2', hardware: hw(72) }],
    [{ config: cfg(32768, { drafting: 'dflash2' }), values: {}, drafter: 'mtp', hardware: hw(72) }],
    [{ config: cfg(32768, { drafting: 'dflash2', parallel: 4 }), values: {}, drafter: 'dflash2', hardware: hw(72) }],
    [{ config: cfg(32768), values: { batchMtp: true }, hardware: hw(72) }],
    [{ config: cfg(32768), values: { batchMtp: false }, hardware: hw(72) }],
    [{ config: cfg(32768, { batchMtp: false }), values: {}, hardware: hw(72) }],
    [{ config: cfg(32768, { batchMtp: true }), values: {}, hardware: hw(20) }],
    [{ config: cfg(32768), values: { batchMtp: 'yes' }, hardware: hw(72) }],
    [{ config: cfg(32768), values: { batchMtp: null }, hardware: hw(72) }],
    [{ config: cfg(32768), values: { batchMtp: true, parallel: 2 }, hardware: hw(12) }],
    [{ config: cfg(32768), values: { batchMtp: true, parallel: 4 }, hardware: hw(72), drafter: 'dflash2' }],
    [{ config: cfg(32768), values: { batchMtp: true, parallel: 4 }, hardware: hw(72, 2), drafter: 'dflash2' }],
    [{ config: cfg(32768), values: { drafting: 'dflash2', parallel: 2, batchMtp: true }, hardware: hw(12) }],
    [{ config: cfg(32768, { mtp: false }), values: {}, hardware: hw(26.5) }],
    [{ config: cfg(32768), values: {}, hardware: hw(26.5) }],
    [{ config: cfg(32768), values: {}, hardware: hw(24), drafter: null, requested: 4 }],
  ];
  return cases.map(([input]) => [input, hw, cfg]);
}

test('opt-in parallel choose matches JavaScript across fixtures, notes and key order', (t) => {
  const binary = sidecarBinary();
  if (!binary) return t.skip('Blood compiler/binary unavailable');
  for (const [input] of chooseCases()) {
    const js = withEnv(envFor(undefined), () => chooseParallel(input));
    const blood = withEnv(envFor('parallel', { STRATA_BLOOD_BIN: binary, STRATA_BLOOD_STRICT: '1' }), () => chooseParallel(input));
    assert.deepEqual(blood, js, `choose ${JSON.stringify(input)}`);
    assert.equal(JSON.stringify(blood), JSON.stringify(js), `choose order ${JSON.stringify(input)}`);
    assert.equal(blood.note, js.note, `note ${JSON.stringify(input)}`);
    const appliedJs = applyParallel(input.config, js);
    const appliedBlood = applyParallel(input.config, blood);
    assert.deepEqual(appliedBlood, appliedJs, `apply ${JSON.stringify(input)}`);
    const withoutJs = withoutParallel(input.config);
    const withoutBlood = withoutParallel(input.config);
    assert.deepEqual(withoutBlood, withoutJs, `without ${JSON.stringify(input)}`);
  }
  assert.equal(typeof FALLBACK_NOTE, 'string');
});

test('opt-in parallel falls back to JavaScript for non-JSON edge coercion', (t) => {
  const binary = sidecarBinary();
  if (!binary) return t.skip('Blood compiler/binary unavailable');
  const edgeFacts = [
    { max_context: Infinity },
    { model_name: Symbol('s') }, // throws in JS; Blood must not get a chance to differ
  ];
  for (const config of edgeFacts) {
    let jsError = null; let bloodError = null;
    let js; let blood;
    try { js = withEnv(envFor(undefined), () => engineFacts(config)); } catch (error) { jsError = error; }
    try { blood = withEnv(envFor('parallel', { STRATA_BLOOD_BIN: binary, STRATA_BLOOD_STRICT: '1' }), () => engineFacts(config)); } catch (error) { bloodError = error; }
    if (jsError || bloodError) {
      assert.equal(Boolean(bloodError), Boolean(jsError), `facts error ${String(config.model_name)}`);
    } else {
      assert.deepEqual(blood, js);
    }
  }
  const edgeChoose = [
    { config: { args: ['--max-context', '32768'] }, hardware: { gpus: [{ index: 0, vram_gb: 24 }] }, requested: 4.5 },
    { config: { args: ['--max-context', '32768'] }, hardware: { gpus: [{ index: 0, vram_gb: 24 }] }, requested: -1 },
    { config: { args: ['--max-context', '32768'], gpu: [0.5] }, hardware: { gpus: [{ index: 0, vram_gb: 24 }] } },
    { config: { args: ['--max-context', '32768'] }, hardware: { gpus: [null] } },
    { config: { args: ['--max-context', '32768'] }, hardware: { gpus: 5 } },
    { config: { args: ['--max-context', '32768'] }, hardware: { gpus: [, { index: 0, vram_gb: 24 }] } },
  ];
  for (const input of edgeChoose) {
    let jsError = null; let bloodError = null; let js; let blood;
    try { js = withEnv(envFor(undefined), () => chooseParallel(input)); } catch (error) { jsError = error; }
    try { blood = withEnv(envFor('parallel', { STRATA_BLOOD_BIN: binary, STRATA_BLOOD_STRICT: '1' }), () => chooseParallel(input)); } catch (error) { bloodError = error; }
    assert.equal(Boolean(bloodError), Boolean(jsError), `choose error ${JSON.stringify(input.hardware)} requested=${String(input.requested)}`);
    if (!jsError) assert.deepEqual(blood, js, `choose edge ${JSON.stringify(input.hardware)} requested=${String(input.requested)}`);
  }
});
