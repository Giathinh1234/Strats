#!/usr/bin/env node
// Build and run the Blood vs Rust vs C++ vs Swift vs Go (plus JS/Python) benchmark suite.
// No model, server, or engine process is started. Everything is CPU-only and deterministic.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const BUILD = path.join(ROOT, '.build');
mkdirSync(BUILD, { recursive: true });
const BLOOD = existsSync(path.join(process.env.HOME, '.blood', 'bin', 'blood'))
  ? path.join(process.env.HOME, '.blood', 'bin', 'blood')
  : 'blood';

function cleanEnv(extra = {}) {
  const env = { ...process.env, ...extra };
  for (const key of Object.keys(env)) {
    if (key.startsWith('STRATA_')) delete env[key];
  }
  return env;
}

function run(cmd, args, opts = {}) {
  const t0 = process.hrtime.bigint();
  const result = spawnSync(cmd, args, {
    cwd: opts.cwd || ROOT,
    env: cleanEnv(opts.env || {}),
    encoding: 'utf8',
    input: opts.input,
    timeout: opts.timeout || 120000,
    maxBuffer: 32 * 1024 * 1024,
  });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  return { status: result.status, stdout: result.stdout || '', stderr: result.stderr || '', ms };
}

function must(cmd, args, opts = {}) {
  const r = run(cmd, args, opts);
  if (r.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} failed (${r.status}):\n${r.stderr}\n${r.stdout}`);
  }
  return r;
}

function firstLine(cmd, args) {
  const r = run(cmd, args, { timeout: 15000 });
  if (r.status !== 0) return `${cmd} unavailable (${r.stderr.trim()})`;
  return r.stdout.trim().split('\n')[0];
}

const out = (name) => path.join(BUILD, name);

const buildJobs = [
  {
    name: 'cpp', label: 'C++ (clang++)', out: out('cpp_bench'),
    cmd: 'clang++', args: ['-O3', '-std=c++20', '-mcpu=native', 'cpp/main.cpp', '-o', out('cpp_bench')],
    flags: 'clang++ -O3 -std=c++20 -mcpu=native',
  },
  {
    name: 'rust_checked', label: 'Rust checked', out: out('rust_bench'),
    cmd: 'rustc', args: ['-C', 'opt-level=3', '-C', 'target-cpu=native', '-C', 'overflow-checks=yes', 'rust/main.rs', '-o', out('rust_bench')],
    flags: 'rustc -C opt-level=3 -C target-cpu=native -C overflow-checks=yes',
  },
  {
    name: 'rust_unchecked', label: 'Rust unchecked', out: out('rust_unchecked_bench'),
    cmd: 'rustc', args: ['-C', 'opt-level=3', '-C', 'target-cpu=native', '-C', 'overflow-checks=no', 'rust/main.rs', '-o', out('rust_unchecked_bench')],
    flags: 'rustc -C opt-level=3 -C target-cpu=native -C overflow-checks=no',
  },
  {
    name: 'swift', label: 'Swift (swiftc)', out: out('swift_bench'),
    cmd: 'swiftc', args: ['-O', '-whole-module-optimization', 'swift/main.swift', '-o', out('swift_bench')],
    flags: 'swiftc -O -whole-module-optimization',
  },
  {
    name: 'go', label: 'Go (gc)', out: out('go_bench'),
    cmd: 'go', args: ['build', '-o', out('go_bench'), 'go/main.go'],
    flags: 'go build (gc default optimizations, CGO off)',
    env: { CGO_ENABLED: '0' },
  },
  {
    name: 'blood', label: 'Blood', out: out('blood_bench'),
    cmd: BLOOD, args: ['build', '--release', '--opt', '3', '--lto', 'thin', '-o', out('blood_bench')],
    cwd: path.join(ROOT, 'blood'),
    env: { BLOOD_CPU: 'native' },
    flags: 'BLOOD_CPU=native blood build --release --opt 3 --lto thin',
  },
  {
    name: 'cpp_launcher', label: 'C++ launcher', out: out('cpp_launcher'),
    cmd: 'clang++', args: ['-O3', '-std=c++20', '-mcpu=native', 'launchers/cpp/main.cpp', '-o', out('cpp_launcher')],
    flags: 'clang++ -O3 -std=c++20 -mcpu=native',
  },
  {
    name: 'rust_launcher', label: 'Rust launcher', out: out('rust_launcher'),
    cmd: 'rustc', args: ['-C', 'opt-level=3', '-C', 'target-cpu=native', 'launchers/rust/main.rs', '-o', out('rust_launcher')],
    flags: 'rustc -C opt-level=3 -C target-cpu=native',
  },
  {
    name: 'swift_launcher', label: 'Swift launcher', out: out('swift_launcher'),
    cmd: 'swiftc', args: ['-O', '-whole-module-optimization', 'launchers/swift/main.swift', '-o', out('swift_launcher')],
    flags: 'swiftc -O -whole-module-optimization',
  },
  {
    name: 'go_launcher', label: 'Go launcher', out: out('go_launcher'),
    cmd: 'go', args: ['build', '-o', out('go_launcher'), 'launchers/go/main.go'],
    flags: 'go build (gc default optimizations, CGO off)',
    env: { CGO_ENABLED: '0' },
  },
  {
    name: 'blood_launcher', label: 'Blood launcher', out: out('blood_launcher'),
    cmd: BLOOD, args: ['build', '--release', '--opt', '3', '--lto', 'thin', '-o', out('blood_launcher')],
    cwd: path.join(ROOT, 'launchers', 'blood'),
    env: { BLOOD_CPU: 'native' },
    flags: 'BLOOD_CPU=native blood build --release --opt 3 --lto thin',
  },
];

console.log('=== Building ===');
const builds = [];
for (const job of buildJobs) {
  rmSync(job.out, { force: true });
  const r = must(job.cmd, job.args, { cwd: job.cwd, env: job.env, timeout: 180000 });
  const bytes = statSync(job.out).size;
  builds.push({ name: job.name, label: job.label, flags: job.flags, buildMs: r.ms, bytes });
  console.log(`${job.label.padEnd(18)} ${r.ms.toFixed(1).padStart(8)} ms ${String(bytes).padStart(10)} bytes`);
}

const versions = {
  os: firstLine('uname', ['-srm']),
  cpu: firstLine('sysctl', ['-n', 'machdep.cpu.brand_string']),
  memoryBytes: Number(firstLine('sysctl', ['-n', 'hw.memsize'])) || null,
  logicalCpus: os.cpus().length,
  blood: firstLine(BLOOD, ['--version']),
  rustc: firstLine('rustc', ['--version']),
  clang: firstLine('clang++', ['--version']),
  swift: firstLine('swiftc', ['--version']),
  go: firstLine('go', ['version']),
  node: firstLine('node', ['--version']),
  python: firstLine('python3', ['--version']),
};

const benches = [
  { name: 'cpp', label: 'C++ (clang++)', cmd: out('cpp_bench'), kind: 'compiled' },
  { name: 'rust_checked', label: 'Rust checked', cmd: out('rust_bench'), kind: 'compiled' },
  { name: 'rust_unchecked', label: 'Rust unchecked', cmd: out('rust_unchecked_bench'), kind: 'compiled' },
  { name: 'swift', label: 'Swift (swiftc)', cmd: out('swift_bench'), kind: 'compiled' },
  { name: 'go', label: 'Go (gc)', cmd: out('go_bench'), kind: 'compiled' },
  { name: 'blood', label: 'Blood', cmd: out('blood_bench'), kind: 'compiled' },
  { name: 'js', label: 'JavaScript (Node/V8)', cmd: 'node', baseArgs: [path.join(ROOT, 'js', 'main.mjs')], kind: 'js' },
  { name: 'python', label: 'Python (CPython)', cmd: 'python3', baseArgs: [path.join(ROOT, 'python', 'main.py')], kind: 'python' },
];

const workloadSpec = {
  sampler: {
    parity: 5,
    args: { compiled: 400, js: 40, python: 5 },
    runs: { compiled: 9, js: 5, python: 5 },
  },
  matvec: {
    parity: 2,
    args: { compiled: 150, js: 8, python: 2 },
    runs: { compiled: 9, js: 5, python: 5 },
  },
  sort: {
    parity: 2,
    args: { compiled: 10, js: 4, python: 4 },
    runs: { compiled: 9, js: 5, python: 5 },
  },
};

function parseOutput(stdout, workload) {
  const line = stdout.trim().split('\n').filter(Boolean).pop() || '';
  const m = /^workload=(\w+) ns_per_iter=([^\s]+) checksum=(\d+)(?: kept=(\d+))?$/.exec(line.trim());
  if (!m || m[1] !== workload) throw new Error(`unexpected output for ${workload}: ${JSON.stringify(stdout)}`);
  const ns = Number(m[2]);
  if (!Number.isFinite(ns)) throw new Error(`unexpected ns value: ${JSON.stringify(m[2])}`);
  return { ns, checksum: m[3], kept: m[4] || null, line };
}

function runOne(bench, workload, iterations) {
  const args = [...(bench.baseArgs || []), workload, String(iterations)];
  const r = must(bench.cmd, args, { timeout: 60000 });
  return parseOutput(r.stdout, workload);
}

console.log('\n=== Correctness parity (same iteration counts) ===');
const parity = {};
for (const [workload, spec] of Object.entries(workloadSpec)) {
  parity[workload] = {};
  const reference = runOne(benches[0], workload, spec.parity);
  parity[workload].reference = { ...reference, implementation: benches[0].name };
  for (const bench of benches) {
    const got = runOne(bench, workload, spec.parity);
    const ok = got.checksum === reference.checksum && got.kept === reference.kept;
    parity[workload][bench.name] = { checksum: got.checksum, kept: got.kept, ok };
    if (!ok) throw new Error(`parity mismatch: ${bench.name} ${workload} got ${JSON.stringify(got)} expected ${JSON.stringify(reference)}`);
  }
  console.log(`${workload.padEnd(8)} iterations=${spec.parity} checksum=${reference.checksum}${reference.kept ? ` kept=${reference.kept}` : ''}  all ${benches.length} implementations match`);
}

function stats(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const quantile = (q) => {
    const pos = (sorted.length - 1) * q;
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
  };
  return {
    runs: samples.length,
    samples,
    min: sorted[0],
    median: quantile(0.5),
    p95: quantile(0.95),
    max: sorted[sorted.length - 1],
  };
}

console.log('\n=== Throughput / per-iteration timings (internal monotonic clock) ===');
const timings = {};
for (const [workload, spec] of Object.entries(workloadSpec)) {
  timings[workload] = {};
  for (const bench of benches) {
    const iterations = spec.args[bench.kind];
    const runs = spec.runs[bench.kind];
    runOne(bench, workload, iterations); // untimed process warmup
    const samples = [];
    let last = null;
    for (let i = 0; i < runs; i += 1) {
      last = runOne(bench, workload, iterations);
      samples.push(last.ns);
    }
    timings[workload][bench.name] = { iterations, checksum: last.checksum, kept: last.kept, ...stats(samples) };
    console.log(`${workload.padEnd(8)} ${bench.label.padEnd(20)} iters=${String(iterations).padStart(4)} median=${(stats(samples).median / 1e6).toFixed(3)} ms p95=${(stats(samples).p95 / 1e6).toFixed(3)} ms`);
  }
}

console.log('\n=== Ablation: Blood matvec with @overflow(wrap) ===');
const ablationIterations = workloadSpec.matvec.args.compiled;
const ablationReference = runOne(benches.find((b) => b.name === 'cpp'), 'matvec', ablationIterations);
const bloodBench = benches.find((b) => b.name === 'blood');
function runBloodWrap(iterations) {
  const r = must(bloodBench.cmd, ['matvec-wrap', String(iterations)], { timeout: 60000 });
  return parseOutput(r.stdout, 'matvec');
}
const wrapWarm = runBloodWrap(ablationIterations);
const wrapSamples = [];
for (let i = 0; i < workloadSpec.matvec.runs.compiled; i += 1) wrapSamples.push(runBloodWrap(ablationIterations).ns);
const wrapSummary = stats(wrapSamples);
if (wrapWarm.checksum !== ablationReference.checksum) {
  throw new Error(`ablation parity mismatch: blood matvec-wrap checksum ${wrapWarm.checksum} != ${ablationReference.checksum}`);
}
const ablation = {
  iterations: ablationIterations,
  checksum: ablationReference.checksum,
  bloodMatvecWrap: { label: 'Blood with @overflow(wrap) on matvec', ...wrapSummary },
};
console.log(`Blood matvec-wrap iters=${ablationIterations} median=${(wrapSummary.median / 1e6).toFixed(3)} ms p95=${(wrapSummary.p95 / 1e6).toFixed(3)} ms checksum=${ablationReference.checksum} match`);

const latencyPayload = '{"command":"slot-cache.mib"}\n';
const expectedResponse = '{"ok":true,"result":2048}\n';
const launchers = [
  { name: 'blood', label: 'Blood launcher', cmd: out('blood_launcher'), args: [], bytes: statSync(out('blood_launcher')).size },
  { name: 'cpp', label: 'C++ launcher', cmd: out('cpp_launcher'), args: [], bytes: statSync(out('cpp_launcher')).size },
  { name: 'rust', label: 'Rust launcher', cmd: out('rust_launcher'), args: [], bytes: statSync(out('rust_launcher')).size },
  { name: 'swift', label: 'Swift launcher', cmd: out('swift_launcher'), args: [], bytes: statSync(out('swift_launcher')).size },
  { name: 'go', label: 'Go launcher', cmd: out('go_launcher'), args: [], bytes: statSync(out('go_launcher')).size },
  { name: 'node', label: 'Node.js launcher', cmd: 'node', args: [path.join(ROOT, 'js', 'launcher.mjs')], bytes: null },
  { name: 'python', label: 'Python launcher', cmd: 'python3', args: [path.join(ROOT, 'python', 'launcher.py')], bytes: null },
];

console.log('\n=== Process spawn + stdio roundtrip latency ===');
const latency = {};
for (const launcher of launchers) latency[launcher.name] = [];
const LATENCY_WARMUP = 5;
const LATENCY_RUNS = 80;
for (const launcher of launchers) {
  for (let i = 0; i < LATENCY_WARMUP; i += 1) {
    const r = must(launcher.cmd, launcher.args, { input: latencyPayload, timeout: 15000 });
    if (r.stdout !== expectedResponse) throw new Error(`launcher output mismatch ${launcher.name}: ${JSON.stringify(r.stdout)}`);
  }
}
for (let round = 0; round < LATENCY_RUNS; round += 1) {
  for (let j = 0; j < launchers.length; j += 1) {
    const launcher = launchers[(j + round) % launchers.length];
    const t0 = process.hrtime.bigint();
    const r = spawnSync(launcher.cmd, launcher.args, {
      cwd: ROOT,
      env: cleanEnv(),
      input: latencyPayload,
      encoding: 'utf8',
      timeout: 15000,
      maxBuffer: 1024 * 1024,
    });
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    if (r.status !== 0) throw new Error(`launcher failed ${launcher.name}: ${r.stderr}`);
    if (r.stdout !== expectedResponse) throw new Error(`launcher output mismatch ${launcher.name}: ${JSON.stringify(r.stdout)}`);
    latency[launcher.name].push(ms);
  }
}
const latencyResults = {};
for (const launcher of launchers) {
  const s = stats(latency[launcher.name]);
  latencyResults[launcher.name] = { label: launcher.label, bytes: launcher.bytes, ...s };
  console.log(`${launcher.label.padEnd(18)} median=${s.median.toFixed(3)} ms p95=${s.p95.toFixed(3)} ms min=${s.min.toFixed(3)} ms`);
}

const generatedAt = new Date().toISOString();
const results = {
  generatedAt,
  platform: { ...versions, cpus: os.cpus().length },
  builds,
  parity,
  workloadSpec,
  timings,
  ablation,
  latency: { payloadBytes: Buffer.byteLength(latencyPayload), runs: LATENCY_RUNS, results: latencyResults },
};
writeFileSync(path.join(BUILD, 'results.json'), `${JSON.stringify(results, null, 2)}\n`);

const fmtMs = (ns) => (ns / 1e6).toFixed(3);
const esc = (s) => String(s).replaceAll('|', '\\|');
const buildBy = Object.fromEntries(builds.map((b) => [b.name, b]));
const lines = [];
lines.push('# Blood vs Rust / C++ / Swift / Go benchmark results');
lines.push('');
lines.push(`Generated: ${generatedAt}`);
lines.push('');
lines.push(`- OS: ${versions.os}`);
lines.push(`- CPU: ${versions.cpu} (${versions.logicalCpus} logical CPUs)`);
lines.push(`- Memory: ${versions.memoryBytes ? `${(versions.memoryBytes / 1024 ** 3).toFixed(2)} GiB` : 'unknown'}`);
lines.push(`- Blood: ${versions.blood}`);
lines.push(`- Rust: ${versions.rustc}`);
lines.push(`- C++: ${versions.clang}`);
lines.push(`- Swift: ${versions.swift}`);
lines.push(`- Go: ${versions.go}`);
lines.push(`- Node: ${versions.node}`);
lines.push(`- Python: ${versions.python}`);
lines.push('');
lines.push('## Build time and binary size');
lines.push('');
lines.push('| Implementation | Build flags | Build wall time (ms) | Binary bytes |');
lines.push('|---|---|---:|---:|');
for (const b of builds) lines.push(`| ${esc(b.label)} | \`${esc(b.flags)}\` | ${b.buildMs.toFixed(1)} | ${b.bytes} |`);
lines.push('');
lines.push('Builds ran sequentially after deleting the previous output. Compiler and Blood caches were warm; build times are wall-clock including process startup.');
lines.push('');
lines.push('## Correctness parity');
lines.push('');
lines.push('Each implementation is deterministic and must print the same checksum (and `kept` for sampler) on the same iteration counts.');
lines.push('');
lines.push('| Workload | Parity iterations | Expected checksum | Results |');
lines.push('|---|---:|---|---|');
for (const [workload, spec] of Object.entries(workloadSpec)) {
  const ref = parity[workload].reference;
  const passing = benches.filter((b) => parity[workload][b.name].ok).length;
  lines.push(`| ${workload} | ${spec.parity} | ${ref.checksum}${ref.kept ? ` kept=${ref.kept}` : ''} | ${passing}/${benches.length} implementations match |`);
}
lines.push('');
lines.push('## Per-iteration work time');
lines.push('');
lines.push('Lower is better. Median (p95) milliseconds per iteration from each program\'s internal monotonic clock; setup and one untimed warmup are excluded. Iteration counts differ for the interpreted baselines so each process finishes in about the same order of magnitude; `ns_per_iter` is normalized per iteration.');
lines.push('');
lines.push('| Implementation | sampler median (p95) ms | matvec median (p95) ms | sort median (p95) ms |');
lines.push('|---|---:|---:|---:|');
for (const bench of benches) {
  const cells = ['sampler', 'matvec', 'sort'].map((w) => {
    const t = timings[w][bench.name];
    return `${fmtMs(t.median)} (${fmtMs(t.p95)}) [${t.iterations} iters]`;
  });
  lines.push(`| ${esc(bench.label)} | ${cells.join(' | ')} |`);
}
lines.push('');
lines.push('### Relative to the fastest measured implementation');
lines.push('');
lines.push('| Implementation | sampler | matvec | sort |');
lines.push('|---|---:|---:|---:|');
for (const bench of benches) {
  const cells = ['sampler', 'matvec', 'sort'].map((w) => {
    const best = Math.min(...benches.map((b) => timings[w][b.name].median));
    return `${(timings[w][bench.name].median / best).toFixed(2)}x`;
  });
  lines.push(`| ${esc(bench.label)} | ${cells.join(' | ')} |`);
}
lines.push('');
lines.push('### Overflow-check ablation on matvec');
lines.push('');
lines.push('Blood keeps integer overflow checks on in release builds by default. The annotated variant below marks only `matvec_one` with `@overflow(wrap)`; the algorithm and inputs are unchanged and the checksum is verified against C++. The same single Blood binary supports both rows.');
lines.push('');
lines.push('| Matvec implementation | Median (p95) ms/iter | Relative to C++ |');
lines.push('|---|---:|---:|');
{
  const cppMedian = timings.matvec.cpp.median;
  const rows = [
    ['Blood default (checks on)', timings.matvec.blood],
    ['Blood matvec `@overflow(wrap)`', ablation.bloodMatvecWrap],
    ['Rust checked', timings.matvec.rust_checked],
    ['Rust unchecked', timings.matvec.rust_unchecked],
    ['C++ (clang++)', timings.matvec.cpp],
    ['Swift', timings.matvec.swift],
    ['Go', timings.matvec.go],
  ];
  for (const [label, t] of rows) lines.push(`| ${label} | ${fmtMs(t.median)} (${fmtMs(t.p95)}) | ${(t.median / cppMedian).toFixed(2)}x |`);
}
lines.push('');
lines.push('## Process spawn + stdio JSON roundtrip latency');
lines.push('');
lines.push(`Each launcher reads ${Buffer.byteLength(latencyPayload)} bytes of stdin, writes a fixed JSON response and exits. Measured in Node with \`spawnSync\` (${LATENCY_RUNS} interleaved runs after ${LATENCY_WARMUP} warmups), so the Node spawn overhead is common to every row.`);
lines.push('');
lines.push('| Launcher | Binary bytes | Median (ms) | p95 (ms) | Min (ms) |');
lines.push('|---|---:|---:|---:|---:|');
for (const launcher of launchers) {
  const s = latencyResults[launcher.name];
  lines.push(`| ${esc(launcher.label)} | ${s.bytes === null ? 'n/a (script)' : s.bytes} | ${s.median.toFixed(3)} | ${s.p95.toFixed(3)} | ${s.min.toFixed(3)} |`);
}
lines.push('');
lines.push('## Notes and limits');
lines.push('');
lines.push('- CPU-only microbenchmarks of deterministic sampler, int8 matrix-vector and 500k-element sort kernels. No Metal/CUDA, no language model, no Strata engine was started or timed.');
lines.push('- C++ and Rust unchecked compile without bounds/overflow traps; Rust checked, Blood (release keeps overflow checks), Swift and Go keep their default safety checks. The checked/unchecked Rust rows show how much that choice matters rather than claiming one language is uniformly faster.');
lines.push('- JavaScript and Python are included as interpreted/JIT baselines. Their iteration counts are lower to keep runs short; their setup cost is outside the reported per-iteration time but inside process wall time.');
lines.push('- Timings are single-machine medians over repeated process runs with interleaved order in the spawn-latency test. They are not a statistically rigorous or multi-architecture comparison.');
lines.push('- Sources: `blood/`, `cpp/`, `rust/`, `swift/`, `go/`, `js/`, `python/`, `launchers/`; reproduce with `node benchmarks/blood-vs-languages/run.mjs`.');
lines.push('');
writeFileSync(path.join(ROOT, 'RESULTS.md'), lines.join('\n'));
console.log(`\nWrote ${path.join(ROOT, 'RESULTS.md')} and .build/results.json`);
