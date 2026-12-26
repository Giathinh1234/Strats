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
