import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildQwen4Command, buildQwen4ServeArgs, createQwen4Collector, parseQwen4Process, pickQwen4Context, pickQwen4Engine, pickQwen4Files, pickQwen4Variant, qwen4ArenaPlan, qwen4LaunchBlocker, qwen4MtpEnabled, qwen4Paths, qwen4SpecForContext, qwen4SpecLabel, qwen4VariantEnv, qwen4VariantLabel, stopQwen4Process, qwen4EngineCandidates, qwen4EngineInventory, qwen4SpeedTips, qwen4ContextRisk } from '../server/qwen4-status.mjs';

test('qwen4 status: process parser finds only the custom engine', () => {
  const ps = [
    '  101 /opt/homebrew/bin/node server/index.mjs',
    '  202 /Users/giathinh/strata/engine/build-q4lite/strata --pack /Users/giathinh/Documents/Strata/packs/qwen4-q2k --max-context 32768 --greedy',
    '  303 /usr/bin/python3 -m http.server',
  ].join('\n');
  assert.deepEqual(parseQwen4Process(ps), { pid: 202, contextMax: 32768 });
  assert.equal(parseQwen4Process('  101 node server/index.mjs\n'), null);
  assert.equal(parseQwen4Process(''), null);
  assert.equal(parseQwen4Process(null), null);
  // Fork binary lives in build-metal-q4lite — must match too.
  const forkPs = '  404 /Users/giathinh/strata-mac-engine/engine-fork/build-metal-q4lite/strata --pack /Users/giathinh/Documents/Strata/packs/qwen4-q4k --max-context 32768';
  assert.deepEqual(parseQwen4Process(forkPs), { pid: 404, contextMax: 32768 });
});

test('qwen4 status: command names the pack, both shards and the profile', () => {
  const paths = qwen4Paths('/Users/giathinh', { engineId: 'fork', files: pickQwen4Files('/Users/giathinh', 'fork', () => true) });
  const command = buildQwen4Command(paths, [
    'Qwen4-35B-A3B-UD-Q2_K_XL-00002-of-00002.gguf',
    'Qwen4-35B-A3B-UD-Q2_K_XL-00001-of-00002.gguf',
  ], qwen4ArenaPlan('performance', 16));
  assert.match(command, /cd \/Users\/giathinh\/strata\/engine/);
  assert.match(command, /--pack \/Users\/giathinh\/Documents\/Strata\/packs\/qwen4-q4k/);
  assert.match(command, /00001-of-00002\.gguf/);
  assert.match(command, /--ple-gguf .*00002-of-00002\.gguf/);
  assert.match(command, /--expert-profile \/Users\/giathinh\/Documents\/Strata\/qwen4-profile\.bin/);
  assert.match(command, /STRATA_METAL_ARENA_GB=7\.0/);
});

test('qwen4 status: stop refuses a PID that is not the matched engine', async () => {
  await assert.rejects(() => stopQwen4Process(999999), /No Qwen4 engine process/);
});

test('qwen4 shards: sorted names still pick 00001 as native and 00002 as PLE', () => {
  // Regression: "00001-of-00002" contains "00002", so a bare substring search
  // silently used shard 1 for both roles and the engine exited at PLE open.
  const paths = qwen4Paths('/Users/giathinh');
  const sorted = [
    'Qwen4-35B-A3B-UD-Q2_K_XL-00001-of-00002.gguf',
    'Qwen4-35B-A3B-UD-Q2_K_XL-00002-of-00002.gguf',
  ];
  const args = buildQwen4ServeArgs(paths, sorted);
  assert.equal(args[args.indexOf('--native') + 1].endsWith('-00001-of-00002.gguf'), true);
  assert.equal(args[args.indexOf('--ple-gguf') + 1].endsWith('-00002-of-00002.gguf'), true);
  const command = buildQwen4Command(paths, sorted);
  assert.match(command, /--native .*00001-of-00002\.gguf/);
  assert.match(command, /--ple-gguf .*00002-of-00002\.gguf/);
});

test('qwen4 launch: serve argv is the measured run in --serve mode', () => {
  const paths = qwen4Paths('/Users/giathinh', { files: { quant: 'q4k', pack: '/Users/giathinh/Documents/Strata/packs/qwen4-q4k', shardsDir: '/Users/giathinh/Documents/Strata/qwen4-35b-a3b-q4k/UD-Q4_K_XL' } });
  const args = buildQwen4ServeArgs(paths, [
    'Qwen4-35B-A3B-UD-Q4_K_XL-00002-of-00002.gguf',
    'Qwen4-35B-A3B-UD-Q4_K_XL-00001-of-00002.gguf',
  ]);
  assert.deepEqual(args, [
    '--serve',
    '--pack', '/Users/giathinh/Documents/Strata/packs/qwen4-q4k',
    '--native', '/Users/giathinh/Documents/Strata/qwen4-35b-a3b-q4k/UD-Q4_K_XL/Qwen4-35B-A3B-UD-Q4_K_XL-00001-of-00002.gguf',
    '--ple-gguf', '/Users/giathinh/Documents/Strata/qwen4-35b-a3b-q4k/UD-Q4_K_XL/Qwen4-35B-A3B-UD-Q4_K_XL-00002-of-00002.gguf',
    '--expert-profile', '/Users/giathinh/Documents/Strata/qwen4-profile.bin',
    '--max-context', '262144',
    '--mmap-experts',
    '--spec', '2',
    '--prefill', 'auto',
  ]);
  assert.equal(buildQwen4ServeArgs(paths, ['only-one.gguf']), null);
});

test('qwen4 launch: blocker names the first missing piece', () => {
  const paths = qwen4Paths('/Users/giathinh');
  const shards = ['Qwen4-35B-A3B-UD-Q2_K_XL-00001-of-00002.gguf', 'Qwen4-35B-A3B-UD-Q2_K_XL-00002-of-00002.gguf'];
  assert.match(qwen4LaunchBlocker(paths, shards, { pack: true, profile: true, engine: false }), /engine binary is missing/);
  assert.match(qwen4LaunchBlocker(paths, shards, { pack: false, profile: true, engine: true }), /pack is missing/);
  assert.match(qwen4LaunchBlocker(paths, shards, { pack: true, profile: false, engine: true }), /expert profile is missing/);
  assert.match(qwen4LaunchBlocker(paths, [], { pack: true, profile: true, engine: true }), /shards is missing|shard is missing/);
  assert.equal(qwen4LaunchBlocker(paths, shards, { pack: true, profile: true, engine: true }), null);
});

test('qwen4 arena plan: dynamic per-machine budgets per mode', () => {
  // 16 GB (measured machine): performance is the sweet spot, normal fits
  // its ~8 GB cap, sport trades headroom for a bigger arena.
  assert.deepEqual(qwen4ArenaPlan('performance', 16), { mode: 'performance', ramGb: 16, arenaGb: 7, keepFreeGb: 4.1, plannedGb: 11.9 });
  assert.deepEqual(qwen4ArenaPlan('sport', 16), { mode: 'sport', ramGb: 16, arenaGb: 8, keepFreeGb: 3.1, plannedGb: 12.9 });
  assert.deepEqual(qwen4ArenaPlan('normal', 16), { mode: 'normal', ramGb: 16, arenaGb: 3, keepFreeGb: 8.1, plannedGb: 7.9 });
  // Bigger machines scale, capped so the SSD bottleneck stays fed, not flooded.
  assert.equal(qwen4ArenaPlan('performance', 32).arenaGb, 9);
  assert.equal(qwen4ArenaPlan('sport', 32).arenaGb, 12);
  assert.equal(qwen4ArenaPlan('normal', 32).arenaGb, 6);
  // Small machines clamp at the floors instead of going negative.
  assert.equal(qwen4ArenaPlan('sport', 8).arenaGb, 5);
  assert.equal(qwen4ArenaPlan('normal', 8).arenaGb, 3);
  // Unknown/default mode falls back to performance.
  assert.equal(qwen4ArenaPlan('bogus', 16).mode, 'performance');
  assert.equal(qwen4ArenaPlan(undefined, 16).mode, 'performance');
  assert.equal(qwen4ArenaPlan().mode, 'performance');
});

test('qwen4 collector: T lines accumulate ids, DONE resolves, ERR rejects', async () => {
  const seen = [];
  const c = createQwen4Collector((id) => seen.push(id));
  c.push('READY 32768 stop hold holdb');
  c.push('T 9707');
  c.push('noise line');
  c.push('T 11');
  c.push('T notanumber');
  c.push('DONE 2 5 100 120 stop');
  assert.deepEqual(await c.promise, [9707, 11]);
  assert.deepEqual(seen, [9707, 11]);

  const bad = createQwen4Collector();
  bad.push('ERR boom');
  await assert.rejects(bad.promise, /ERR boom/);
});

test('qwen4 engine pick: auto follows fork existence, explicit choice wins', () => {
  const saved = { ...process.env };
  delete process.env.STRATA_QWEN4_ENGINE;
  delete process.env.STRATS_QWEN4_ENGINE;
  try {
    const yes = () => true;
    const no = () => false;
    assert.equal(pickQwen4Engine('/h', undefined, yes).id, 'fork');
    assert.equal(pickQwen4Engine('/h', undefined, no).id, 'legacy');
    assert.equal(pickQwen4Engine('/h', 'legacy', yes).id, 'legacy');
    assert.equal(pickQwen4Engine('/h', 'fork', no).id, 'fork');
    assert.equal(pickQwen4Engine('/h', 'bogus', yes).id, 'fork');
    assert.equal(pickQwen4Engine('/h', 'repo-metal', no).id, 'repo-metal');
    assert.match(pickQwen4Engine('/h', 'repo-metal', yes).engine, /strata\/engine\/build-metal-q4lite\/strata$/);
    assert.match(pickQwen4Engine('/h', 'fork', no).engine, /engine-fork\/build-metal-q4lite\/strata$/);
    assert.match(pickQwen4Engine('/h', 'legacy', yes).engine, /strata\/engine\/build-q4lite\/strata$/);
    // Explicit env path always wins under auto.
    process.env.STRATA_QWEN4_ENGINE = '/x/engine-fork/build-metal-q4lite/strata';
    assert.equal(pickQwen4Engine('/h', undefined, no).id, 'fork');
    process.env.STRATA_QWEN4_ENGINE = '/x/engine/build-q4lite/strata';
    assert.equal(pickQwen4Engine('/h', undefined, yes).id, 'legacy');
  } finally {
    delete process.env.STRATA_QWEN4_ENGINE;
    delete process.env.STRATS_QWEN4_ENGINE;
    Object.assign(process.env, saved);
  }
});

test('qwen4 files pick: fork prefers q4k, legacy prefers q2k, falls back', () => {
  const hasQ4k = (p) => p.includes('q4k');
  const hasQ2k = (p) => p.includes('q2k');
  const hasNone = () => false;
  assert.equal(pickQwen4Files('/h', 'fork', hasQ4k).quant, 'q4k');
  assert.equal(pickQwen4Files('/h', 'legacy', hasQ2k).quant, 'q2k');
  assert.equal(pickQwen4Files('/h', 'fork', hasQ2k).quant, 'q2k');
  assert.equal(pickQwen4Files('/h', 'legacy', hasQ4k).quant, 'q4k');
  assert.equal(pickQwen4Files('/h', 'fork', hasNone).quant, 'q4k');
  assert.equal(pickQwen4Files('/h', 'legacy', hasNone).quant, 'q2k');
  // An empty/partial download folder (dir + pack index, no first shard) is not launchable.
  const q2DirOnly = (p) => (p.includes('q2k') && !p.endsWith('.gguf')) || p.includes('q4k');
  assert.equal(pickQwen4Files('/h', 'legacy', q2DirOnly).quant, 'q4k');
  const q4DirOnly = (p) => p.includes('q2k') || (p.includes('q4k') && !p.endsWith('.gguf'));
  assert.equal(pickQwen4Files('/h', 'fork', q4DirOnly).quant, 'q2k');
});

test('qwen4 serve args: fork adds MTP spec3 + expert-cache only when enabled', () => {
  const shards = [
    'Qwen4-35B-A3B-UD-Q4_K_XL-00001-of-00002.gguf',
    'Qwen4-35B-A3B-UD-Q4_K_XL-00002-of-00002.gguf',
  ];
  const forkPaths = qwen4Paths('/Users/giathinh', { engineId: 'fork', files: pickQwen4Files('/Users/giathinh', 'fork', () => true) });
  const withMtp = buildQwen4ServeArgs(forkPaths, shards, { mtp: true, context: 32768 });
  assert.equal(withMtp[withMtp.indexOf('--spec') + 1], '6');
  assert.equal(withMtp[withMtp.indexOf('--spec-min-p') + 1], '0.4');
  assert.equal(withMtp[withMtp.indexOf('--mtp') + 1], forkPaths.mtpDir);
  assert.equal(withMtp[withMtp.indexOf('--expert-cache') + 1], '64');
  const noMtp = buildQwen4ServeArgs(forkPaths, shards, { mtp: false });
  assert.equal(noMtp[noMtp.indexOf('--spec') + 1], '2');
  assert.equal(noMtp.includes('--mtp'), false);
  assert.equal(noMtp.includes('--spec-min-p'), false);
  // Legacy never gets MTP, even when asked.
  const legacyPaths = qwen4Paths('/Users/giathinh');
  const legacyArgs = buildQwen4ServeArgs(legacyPaths, shards, { mtp: true });
  assert.equal(legacyArgs[legacyArgs.indexOf('--spec') + 1], '2');
  assert.equal(legacyArgs.includes('--mtp'), false);
  assert.equal(qwen4MtpEnabled(forkPaths, true), true);
  assert.equal(qwen4MtpEnabled(legacyPaths, true), false);
  assert.equal(qwen4MtpEnabled(forkPaths, false), false);
});

test('qwen4 variant: a is default, control/b are the legacy options', () => {
  assert.equal(pickQwen4Variant(undefined), 'a');
  assert.equal(pickQwen4Variant(''), 'a');
  assert.equal(pickQwen4Variant('bogus'), 'a');
  assert.equal(pickQwen4Variant('A'), 'a');
  assert.equal(pickQwen4Variant('control'), 'control');
  assert.equal(pickQwen4Variant('CONTROL'), 'control');
  assert.equal(pickQwen4Variant('b'), 'b');
  assert.deepEqual(qwen4VariantEnv('a'), {});
  assert.deepEqual(qwen4VariantEnv('control'), { STRATA_METAL_CONTIG: '0' });
  assert.deepEqual(qwen4VariantEnv('b'), { STRATA_METAL_CONTIG: '0', STRATA_METAL_F16: '1' });
  assert.deepEqual(qwen4VariantEnv('bogus'), {});
  assert.match(qwen4VariantLabel('a'), /experts copy/);
  assert.match(qwen4VariantLabel('control'), /legacy/i);
  assert.match(qwen4VariantLabel('b'), /legacy/i);
});

test('qwen4 variant: fork command carries the variant env, a stays clean', () => {
  const shards = [
    'Qwen4-35B-A3B-UD-Q4_K_XL-00001-of-00002.gguf',
    'Qwen4-35B-A3B-UD-Q4_K_XL-00002-of-00002.gguf',
  ];
  const forkPaths = qwen4Paths('/Users/giathinh', {
    engineId: 'fork',
    engine: '/Users/giathinh/strata-mac-engine/engine-fork/build-metal-q4lite/strata',
    files: pickQwen4Files('/Users/giathinh', 'fork', () => true),
  });
  const plan = qwen4ArenaPlan('performance', 16);
  const a = buildQwen4Command(forkPaths, shards, plan, { variant: 'a' });
  assert.equal(a.includes('STRATA_METAL_CONTIG'), false);
  assert.equal(a.includes('STRATA_METAL_F16'), false);
  const control = buildQwen4Command(forkPaths, shards, plan, { variant: 'control' });
  assert.match(control, /STRATA_METAL_CONTIG=0/);
  assert.equal(control.includes('STRATA_METAL_F16'), false);
  const b = buildQwen4Command(forkPaths, shards, plan, { variant: 'b' });
  assert.match(b, /STRATA_METAL_CONTIG=0/);
  assert.match(b, /STRATA_METAL_F16=1/);
});

test('qwen4 context: long launches use spec 2, 32k keeps spec 6 + MTP gated at 0.4', () => {
  assert.equal(pickQwen4Context(undefined), 262144);
  assert.equal(pickQwen4Context('65536'), 65536);
  assert.equal(pickQwen4Context(131072), 131072);
  assert.equal(pickQwen4Context(262144), 262144);
  assert.equal(pickQwen4Context(524288), 524288);
  assert.equal(pickQwen4Context('1048576'), 1048576);
  assert.equal(pickQwen4Context('bogus'), 262144);
  assert.equal(pickQwen4Context(9999), 262144);
  assert.equal(qwen4SpecForContext(32768, true), 6);
  assert.equal(qwen4SpecForContext(32768, false), 2);
  assert.equal(qwen4SpecForContext(65536, true), 2);
  assert.equal(qwen4SpecForContext(131072, true), 2);
  assert.equal(qwen4SpecForContext(262144, true), 2);
  assert.equal(qwen4SpecForContext(524288, true), 2);
  assert.equal(qwen4SpecForContext(1048576, true), 2);
  assert.match(qwen4SpecLabel(65536, true), /spec 2 \(long context 64k\)/);
  assert.match(qwen4SpecLabel(262144, true), /spec 2 \(long context 256k\)/);
  assert.match(qwen4SpecLabel(524288, true), /spec 2 \(long context 512k\)/);
  assert.match(qwen4SpecLabel(1048576, true), /spec 2 \(long context 1M\)/);
  assert.match(qwen4SpecLabel(32768, true), /spec 6 \+ MTP/);
  assert.equal(qwen4SpecLabel(32768, false), 'spec 2');

  const shards = [
    'Qwen4-35B-A3B-UD-Q4_K_XL-00001-of-00002.gguf',
    'Qwen4-35B-A3B-UD-Q4_K_XL-00002-of-00002.gguf',
  ];
  const forkPaths = qwen4Paths('/Users/giathinh', { engineId: 'fork', files: pickQwen4Files('/Users/giathinh', 'fork', () => true) });
  const long = buildQwen4ServeArgs(forkPaths, shards, { mtp: true, context: 65536 });
  assert.equal(long[long.indexOf('--max-context') + 1], '65536');
  assert.equal(long[long.indexOf('--spec') + 1], '2');
  assert.equal(long[long.indexOf('--mtp') + 1], forkPaths.mtpDir);
  const short = buildQwen4ServeArgs(forkPaths, shards, { mtp: true, context: 32768 });
  assert.equal(short[short.indexOf('--max-context') + 1], '32768');
  assert.equal(short[short.indexOf('--spec') + 1], '6');
  assert.equal(short[short.indexOf('--spec-min-p') + 1], '0.4');
  const defaulted = buildQwen4ServeArgs(forkPaths, shards, { mtp: true });
  assert.equal(defaulted[defaulted.indexOf('--max-context') + 1], '262144', 'no context chosen: the 256k default');
  assert.equal(defaulted[defaulted.indexOf('--spec') + 1], '2');
  const command = buildQwen4Command(forkPaths, shards, qwen4ArenaPlan('performance', 16), { mtp: true, context: 65536 });
  assert.match(command, /--max-context 65536/);
  assert.match(command, /--spec 2\b/);
  const widest = buildQwen4ServeArgs(forkPaths, shards, { mtp: true, context: 262144 });
  assert.equal(widest[widest.indexOf('--max-context') + 1], '262144');
  assert.equal(widest[widest.indexOf('--spec') + 1], '2');
  const huge = buildQwen4ServeArgs(forkPaths, shards, { mtp: true, context: 1048576 });
  assert.equal(huge[huge.indexOf('--max-context') + 1], '1048576');
  assert.equal(huge[huge.indexOf('--spec') + 1], '2');
});

test('qwen4 context risk: 256k is plain, 512k is heavy, 1M is extreme', () => {
  assert.equal(qwen4ContextRisk(32768), null);
  assert.equal(qwen4ContextRisk(131072), null);
  assert.equal(qwen4ContextRisk(262144), null);
  assert.equal(qwen4ContextRisk('bogus'), null, 'unknown falls back to the safe default');

  const heavy = qwen4ContextRisk(524288);
  assert.equal(heavy.level, 'heavy');
  assert.equal(heavy.context, 524288);
  assert.ok(heavy.kvGb > 5 && heavy.kvGb < 5.5, `KV ~5.2 GB, got ${heavy.kvGb}`);
  assert.match(heavy.label, /512k/);
  assert.match(heavy.label, /dangerous/i);
  assert.match(heavy.detail, /slow/i);

  const extreme = qwen4ContextRisk(1048576);
  assert.equal(extreme.level, 'extreme');
  assert.ok(extreme.kvGb > 10 && extreme.kvGb < 11, `KV ~10.3 GB, got ${extreme.kvGb}`);
  assert.match(extreme.label, /1M/);
  assert.match(extreme.detail, /fail/i);

  // The Settings speed tips surface the same warning for the launch context.
  const tips = qwen4SpeedTips({
    engineId: 'fork', mtp: true, contextMax: 1048576,
    plan: { mode: 'normal', arenaGb: 3.0 },
    learnedProfile: { exists: true, modifiedAt: '2026-12-12T00:00:00.000Z' },
    envOverrides: {},
  });
  const danger = tips.find((t) => t.id === 'context-danger');
  assert.ok(danger);
  assert.match(danger.detail, /KV/);
  assert.equal(qwen4SpeedTips({
    engineId: 'fork', mtp: true, contextMax: 262144,
    plan: { mode: 'normal', arenaGb: 3.0 },
    learnedProfile: { exists: true, modifiedAt: '2026-12-12T00:00:00.000Z' },
    envOverrides: {},
  }).some((t) => t.id === 'context-danger'), false);
});

test('qwen4 engines: candidates cover fork, legacy and the repo metal build', () => {
  const c = qwen4EngineCandidates('/h');
  assert.deepEqual(c.map((x) => x.id), ['fork', 'legacy', 'repo-metal']);
  assert.match(c[0].path, /^\/h\/strata-mac-engine\/engine-fork\/build-metal-q4lite\/strata$/);
  assert.equal(c[0].repoDir, null);
  assert.match(c[1].path, /^\/h\/strata\/engine\/build-q4lite\/strata$/);
  assert.equal(c[1].repoDir, '/h/strata');
  assert.match(c[2].path, /^\/h\/strata\/engine\/build-metal-q4lite\/strata$/);
});

test('qwen4 engines: inventory reports exists/sha/active and source staleness', async () => {
  const day = 86400000;
  const t0 = Date.parse('2026-12-06T12:00:00');
  const io = {
    stat: async (p) => (p.includes('build-q4lite') ? { sizeBytes: 5418024, mtimeMs: t0 } : null),
    sha256: async () => '4809924909d10ccfdeadbeef',
    gitHead: async () => ({ hash: 'abc1234', date: '2026-12-13', subject: 'newer source', dirty: true }),
  };
  const inv = await qwen4EngineInventory('/h', '/h/strata/engine/build-q4lite/strata', io);
  assert.equal(inv.length, 3);
  const [fork, legacy, repoMetal] = inv;
  assert.equal(fork.exists, false);
  assert.equal(fork.sha256, null);
  assert.equal(fork.source, null);
  assert.equal(legacy.exists, true);
  assert.equal(legacy.sha256, '4809924909d10ccf');
  assert.equal(legacy.active, true);
  assert.equal(legacy.stale, true, 'binary (Dec 6) predates source HEAD (Dec 13)');
  assert.equal(legacy.source.hash, 'abc1234');
  assert.equal(repoMetal.exists, false, 'repo-metal path also lacks build-q4lite');
  // A binary built after the source HEAD is not stale; git failure degrades to null.
  const fresh = await qwen4EngineInventory('/h', '', {
    stat: async () => ({ sizeBytes: 10, mtimeMs: t0 + 30 * day }),
    sha256: async () => 'x'.repeat(64),
    gitHead: async () => ({ hash: 'abc1234', date: '2026-12-13', subject: '', dirty: false }),
  });
  assert.equal(fresh[1].stale, false);
  const noGit = await qwen4EngineInventory('/h', '', {
    stat: async () => ({ sizeBytes: 10, mtimeMs: t0 }),
    sha256: async () => null,
    gitHead: async () => null,
  });
  assert.equal(noGit[1].source, null);
  assert.equal(noGit[1].stale, false);
  assert.equal(noGit[1].sha256, null);
});

test('qwen4 speed tips: only untried levers, keyed to the actual setup', () => {
  const plan = { mode: 'performance', arenaGb: 7.0 };
  const forkTips = qwen4SpeedTips({
    engineId: 'fork', mtp: false, contextMax: 262144, plan,
    learnedProfile: { exists: false, path: '/h/learned.bin' },
    envOverrides: { arenaGb: '6.5' },
  });
  const ids = forkTips.map((t) => t.id);
  assert.equal(ids.includes('spec-min-p'), false);
  assert.ok(ids.includes('mtp-off'));
  assert.ok(ids.includes('learned-profile-missing'));
  assert.ok(ids.includes('arena-long-context'));
  assert.ok(ids.includes('env-arena-override'));
  // Legacy never gets fork-only tips; 32k + small arena suggests the measured 6.5 GB.
  const legacyTips = qwen4SpeedTips({
    engineId: 'legacy', mtp: false, contextMax: 32768,
    plan: { mode: 'normal', arenaGb: 3.0 },
    learnedProfile: { exists: true, modifiedAt: '2026-12-12T00:00:00.000Z' },
    envOverrides: {},
  });
  const legacyIds = legacyTips.map((t) => t.id);
  assert.equal(legacyIds.includes('spec-min-p'), false);
  assert.equal(legacyIds.includes('mtp-off'), false);
  assert.ok(legacyIds.includes('arena-32k'));
  assert.ok(legacyIds.includes('learned-profile-retrain'));
  // Measured no-wins never come back as tips.
  assert.equal(JSON.stringify(forkTips).includes('AHEAD_BEFORE_WAIT'), false);
  assert.equal(JSON.stringify(forkTips).includes('IO_THREADS'), false);
});
