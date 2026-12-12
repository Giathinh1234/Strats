/**
 * Qwen4-35B-A3B custom-engine status for the GUI.
 *
 * Qwen4 is not a Strata Control family (Control's catalog has no qwen4
 * sizes), so it never appears in the native model library. It runs through
 * the standalone q4_lite Metal engine built in this repo
 * (`engine/build-q4lite/strata`) against a local pack + GGUF shards under
 * ~/Documents/Strata. This module reports that setup honestly — files
 * present or not, engine process running or not — and can stop the exact
 * engine process it matched in `ps` (re-verified by command line before
 * the signal, so a reused/guessed PID can never be killed through here).
 */
import { execFile, spawn, spawnSync } from 'node:child_process';
import { createWriteStream, existsSync, readdirSync } from 'node:fs';
import { readdir as readdirP } from 'node:fs/promises';
import { resolvePython } from './python-resolver.mjs';
import { homedir, tmpdir, totalmem } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

const execFileP = promisify(execFile);

// Fork learned arena profile (demand-counted STRP, 9177 pairs; see engine-fork stream.cpp).
export function learnedProfilePath() {
  return join(homedir(), 'strata-mac-engine', 'learned-profile.bin');
}

/**
 * Engine profiles. Two q4_lite binaries exist on this machine:
 *  - fork:   ~/strata-mac-engine/engine-fork/build-metal-q4lite/strata —
 *            host-dense/head skip gates + MTP drafter support; measured
 *            47.6 tok/s @256 on predictable text, 20.2 on varied text.
 *  - legacy: ~/strata/engine/build-q4lite/strata — this session's engine
 *            (spec 2, no MTP); kept selectable as the fallback.
 * Default ("auto"): fork when its binary exists, else legacy. An explicit
 * STRATA_QWEN4_ENGINE path always wins (id follows the path). Unknown
 * choices fall back to auto. Pure apart from the injectable exists check.
 */
export function pickQwen4Engine(home = homedir(), choice, exists = existsSync) {
  const legacyDefault = join(home, 'strata', 'engine', 'build-q4lite', 'strata');
  const forkDefault = join(home, 'strata-mac-engine', 'engine-fork', 'build-metal-q4lite', 'strata');
  const envPath = process.env.STRATA_QWEN4_ENGINE || '';
  const c = String(choice || process.env.STRATS_QWEN4_ENGINE || 'auto').toLowerCase();
  if (c === 'legacy') return { id: 'legacy', engine: envPath || legacyDefault };
  if (c === 'fork') return { id: 'fork', engine: forkDefault };
  if (envPath) return { id: envPath.includes('engine-fork') ? 'fork' : 'legacy', engine: envPath };
  return exists(forkDefault) ? { id: 'fork', engine: forkDefault } : { id: 'legacy', engine: legacyDefault };
}

/** Quant file sets. The fork preset was measured on Q4_K; legacy on Q2_K.
 *  Each engine prefers its own set and falls back to the other when the
 *  preferred pack/shards are absent. Pure apart from injectable exists. */
export function pickQwen4Files(home = homedir(), engineId = 'legacy', exists = existsSync) {
  const docs = join(home, 'Documents', 'Strata');
  const sets = {
    q2k: { pack: join(docs, 'packs', 'qwen4-q2k'), shardsDir: join(docs, 'qwen4-35b-a3b-q2k', 'UD-Q2_K_XL') },
    q4k: { pack: join(docs, 'packs', 'qwen4-q4k'), shardsDir: join(docs, 'qwen4-35b-a3b-q4k', 'UD-Q4_K_XL') },
  };
  const order = engineId === 'fork' ? ['q4k', 'q2k'] : ['q2k', 'q4k'];
  for (const quant of order) {
    const s = sets[quant];
    if (exists(join(s.pack, 'index.txt'))) return { quant, ...s };
  }
  const [first] = order;
  return { quant: first, ...sets[first] };
}

export function qwen4Paths(home = homedir(), { engineId = 'legacy', engine, files } = {}) {
  const docs = join(home, 'Documents', 'Strata');
  const chosen = files || pickQwen4Files(home, engineId);
  return {
    pack: chosen.pack,
    packIndex: join(chosen.pack, 'index.txt'),
    shardsDir: chosen.shardsDir,
    quant: chosen.quant,
    profile: join(docs, 'qwen4-profile.bin'),
    engine: engine || process.env.STRATA_QWEN4_ENGINE || join(home, 'strata', 'engine', 'build-q4lite', 'strata'),
    engineId,
    mtpGguf: join(home, 'strata-mac-engine', 'mtp-q2_0.gguf'),
    mtpDir: join(home, 'strata-mac-engine', 'mtp-qwen4-rt'),
  };
}

/** MTP is used only by the fork engine, and only when the converted
 *  blk.40 sidecar exists (passing --mtp without it exits at startup). */
export function qwen4MtpEnabled(paths, override) {
  if (override !== undefined) return Boolean(override) && paths.engineId === 'fork';
  return paths.engineId === 'fork' && existsSync(paths.mtpGguf);
}

/** Production resolution: engine choice (auto/fork/legacy/env) + file set. */
export function resolveQwen4Paths(choice) {
  const home = homedir();
  const picked = pickQwen4Engine(home, choice);
  return qwen4Paths(home, { engineId: picked.id, engine: picked.engine });
}

/**
 * Launch variants for the fork engine (measured 2026-12-12, bench3):
 *  - 'a' (default): experts-copy sidecar next to the GGUF (engine
 *    auto-detects it) — same tokens as Control, no scattered reads.
 *  - 'control' (legacy): plain GGUF reads via STRATA_METAL_CONTIG=0.
 *  - 'b' (legacy): CONTIG=0 + STRATA_METAL_F16=1 rough math — 100% token
 *    match on short tasks, drifts on long ones, no measured speed win.
 * Unknown choices fall back to 'a'. Pure, for tests.
 */
export function pickQwen4Variant(choice) {
  const c = String(choice || 'a').toLowerCase();
  return c === 'control' || c === 'b' ? c : 'a';
}

export function qwen4VariantEnv(variant) {
  const v = pickQwen4Variant(variant);
  if (v === 'control') return { STRATA_METAL_CONTIG: '0' };
  if (v === 'b') return { STRATA_METAL_CONTIG: '0', STRATA_METAL_F16: '1' };
  return {};
}

export function qwen4VariantLabel(variant) {
  const v = pickQwen4Variant(variant);
  return v === 'control' ? 'Control (legacy)' : v === 'b' ? 'B · F16 (legacy)' : 'A · experts copy';
}

/**
 * Launch context + speculation depth (measured 2026-12-14, 50k tokens):
 * at 32k the MTP drafter at spec 3 is fastest, but acceptance collapses
 * with long context (0.595/draft at 50k) — spec 2 measured 11.40 tok/s
 * vs spec 3's 10.48 there. So: 32k keeps spec 3 (or spec 2 without MTP);
 * anything longer launches spec 2. Unknown contexts fall back to 262144
 * (256k is the app default now; the KV cost is the user's call).
 * Pure, for tests.
 */
export const QWEN4_CONTEXTS = [32768, 65536, 131072, 262144];

export function pickQwen4Context(choice) {
  const n = Number(choice);
  return QWEN4_CONTEXTS.includes(n) ? n : 262144;
}

export function qwen4SpecForContext(context, useMtp) {
  return pickQwen4Context(context) > 32768 ? 2 : (useMtp ? 3 : 2);
}

export function qwen4SpecLabel(context, useMtp) {
  const ctx = pickQwen4Context(context);
  if (ctx > 32768) return `spec 2 (long context ${Math.round(ctx / 1024)}k)`;
  return useMtp ? 'spec 3 + MTP' : 'spec 2';
}

/** Find the custom engine process in `ps` output, or null. Pure, for tests. */
export function parseQwen4Process(psText) {
  for (const line of String(psText || '').split('\n')) {
    // Both binaries are named `strata` inside a q4lite build dir
    // (build-q4lite legacy, build-metal-q4lite fork) and both reference
    // the qwen4 pack/shards on their command line.
    if (!/(?:build(?:-metal)?-q4lite)\/strata\b/.test(line) || !line.includes('qwen4')) continue;
    const pid = Number(line.trim().split(/\s+/)[0]);
    if (!Number.isInteger(pid) || pid <= 0) continue;
    const ctx = /--max-context\s+(\d+)/.exec(line)?.[1];
    return { pid, contextMax: ctx ? Number(ctx) : null };
  }
  return null;
}

/** Shard 1/2 by their `-00001-`/`-00002-` markers (a bare '00002' search also
 * matches "00001-of-00002", which silently picked the wrong shard). */
function pickShards(shards) {
  return {
    shard1: shards.find((s) => s.includes('-00001-')) ?? '',
    shard2: shards.find((s) => s.includes('-00002-')) ?? '',
  };
}

/**
 * Dynamic per-machine arena budget for the Qwen4 engine. The engine's
 * planned footprint is arena + ~4.9 GB of mapped weights/overhead
 * (measured on a 16 GB M5: 7.0 GB arena -> 11.9 GB planned, the fastest
 * configuration). Modes size the arena from total RAM so any Mac lands
 * on its own sweet spot instead of one machine's constants:
 *   sport       arena = clamp(RAM-8, 5, 12)  (bigger arena, low keep-free)
 *   performance arena = clamp(RAM-9, 4, 9)   (measured sweet spot)
 *   normal      arena = clamp(RAM-13, 3, 6)  (planned fits the ~RAM-8 cap)
 * keep-free is derived so planned stays inside RAM with headroom.
 * Pure (ramGb injectable), for tests.
 */
export function qwen4ArenaPlan(mode = 'performance', ramGb = totalmem() / 1073741824) {
  const m = ['sport', 'performance', 'normal'].includes(mode) ? mode : 'performance';
  const ram = Number.isFinite(ramGb) && ramGb > 0 ? ramGb : totalmem() / 1073741824;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const r1 = (v) => Math.round(v * 10) / 10;
  const [raw, lo, hi] = m === 'sport' ? [ram - 8, 5, 12] : m === 'normal' ? [ram - 13, 3, 6] : [ram - 9, 4, 9];
  const arenaGb = r1(clamp(raw, lo, hi));
  const keepFreeGb = r1(clamp(ram - (arenaGb + 4.9), 2, Math.max(2, ram - 6)));
  return { mode: m, ramGb: r1(ram), arenaGb, keepFreeGb, plannedGb: r1(arenaGb + 4.9) };
}

export function buildQwen4Command(paths, shards, plan = qwen4ArenaPlan(), { mtp, variant, context } = {}) {
  const { shard1, shard2 } = pickShards(shards);
  const engineDir = dirname(dirname(paths.engine));
  const relExe = paths.engine.slice(engineDir.length + 1);
  const useMtp = qwen4MtpEnabled(paths, mtp);
  const ctx = pickQwen4Context(context);
  const variantEnv = paths.engineId === 'fork'
    ? Object.entries(qwen4VariantEnv(variant)).map(([k, v]) => ` ${k}=${v}`).join('')
    : '';
  const forkEnv = paths.engineId === 'fork'
    ? ` STRATA_FORK_SKIP_HOST_DENSE=1 STRATA_FORK_SKIP_HOST_HEAD=1 STRATA_METAL_PREFETCH2=0 STRATA_METAL_CLASS_WASTE=0.15 STRATA_METAL_IO_THREADS=4${existsSync(learnedProfilePath()) ? ` STRATA_METAL_EXPERT_PROFILE=${learnedProfilePath()}` : ''}${variantEnv}`
    : '';
  const mtpArgs = useMtp ? ` --mtp ${paths.mtpDir}` : '';
  const spec = String(qwen4SpecForContext(ctx, useMtp));
  const cacheArgs = paths.engineId === 'fork' ? ' --expert-cache 64' : '';
  return `cd ${engineDir} && STRATA_METAL_PREFETCH=6${forkEnv} STRATA_METAL_KEEP_FREE_GB=${Number(plan.keepFreeGb).toFixed(1)} STRATA_METAL_ARENA_GB=${Number(plan.arenaGb).toFixed(1)} ./${relExe} --pack ${paths.pack} --native ${join(paths.shardsDir, shard1)} --ple-gguf ${join(paths.shardsDir, shard2)} --expert-profile ${paths.profile} --max-context ${ctx} --mmap-experts --spec ${spec}${cacheArgs} --prefill auto${mtpArgs} --tokens "760,6511,314,9338,369" --max-new 64 --greedy --stats`;
}

/**
 * Exact argv for the GUI launch: the same measured run, in `--serve` mode
 * (stays resident, line protocol on stdin/stdout) instead of one-shot
 * generation. Pure, for tests. Returns null when a shard is missing.
 */
export function buildQwen4ServeArgs(paths, shards, { mtp, context } = {}) {
  const { shard1, shard2 } = pickShards(shards);
  if (!shard1 || !shard2) return null;
  const useMtp = qwen4MtpEnabled(paths, mtp);
  const ctx = pickQwen4Context(context);
  const args = [
    '--serve',
    '--pack', paths.pack,
    '--native', join(paths.shardsDir, shard1),
    '--ple-gguf', join(paths.shardsDir, shard2),
    '--expert-profile', paths.profile,
    '--max-context', String(ctx),
    '--mmap-experts',
    '--spec', String(qwen4SpecForContext(ctx, useMtp)),
  ];
  if (paths.engineId === 'fork') args.push('--expert-cache', '64');
  args.push('--prefill', 'auto');
  if (useMtp) args.push('--mtp', paths.mtpDir);
  return args;
}

/** Why a GUI launch cannot run right now, or null when it can. Pure. */
export function qwen4LaunchBlocker(paths, shards, { pack, profile, engine, context }) {
  if (!engine) return 'The custom q4_lite engine binary is missing.';
  if (!pack) return 'The Qwen4 pack is missing (packs/qwen4-q2k/index.txt).';
  if (!profile) return 'The Qwen4 expert profile is missing (qwen4-profile.bin).';
  if (!buildQwen4ServeArgs(paths, shards, { context })) return 'One of the Qwen4 GGUF shards is missing.';
  return null;
}

async function psText() {
  try {
    const { stdout } = await execFileP('ps', ['-axo', 'pid=,command='], { timeout: 5_000 });
    return stdout;
  } catch {
    return '';
  }
}

let shardsCache = { at: 0, dir: null, names: [], inflight: null, backoffUntil: 0 };

/** Shards listing, single-flight + cached: a stalled filesystem open (e.g. a
 *  pending macOS Documents permission) must degrade this status call, never
 *  park the host's threadpool thread after thread as the UI polls. */
async function listQwen4Shards(dir) {
  const now = Date.now();
  const same = shardsCache.dir === dir;
  if (same && shardsCache.inflight) return shardsCache.inflight;
  if (same && now < shardsCache.backoffUntil) return shardsCache.names;
  if (same && now - shardsCache.at < 30000) return shardsCache.names;
  const stale = same ? shardsCache.names : [];
  const run = (async () => {
    try {
      const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error('shards scan timed out')), 2500));
      const names = await Promise.race([readdirP(dir), timeout]);
      shardsCache = { at: Date.now(), dir, names, inflight: null, backoffUntil: 0 };
      return names;
    } catch {
      console.warn('qwen4 · shards scan timed out or failed; serving last known list');
      shardsCache = { at: shardsCache.at, dir, names: stale, inflight: null, backoffUntil: Date.now() + 30000 };
      return stale;
    }
  })();
  shardsCache = { at: shardsCache.at, dir, names: stale, inflight: run, backoffUntil: 0 };
  return run;
}

export async function qwen4Status({ mode, engine, variant, context } = {}) {
  const paths = resolveQwen4Paths(engine);
  const plan = qwen4ArenaPlan(mode);
  const v = pickQwen4Variant(variant);
  const ctx = pickQwen4Context(context);
  const useMtp = qwen4MtpEnabled(paths);
  let shards = [];
  try {
    shards = (await listQwen4Shards(paths.shardsDir)).filter((n) => n.endsWith('.gguf')).sort();
  } catch { /* no shards directory: reported as absent below */ }
  const pack = existsSync(paths.packIndex);
  return {
    present: pack && shards.length > 0,
    pack,
    shards,
    profile: existsSync(paths.profile),
    engine: existsSync(paths.engine),
    enginePath: paths.engine,
    engineId: paths.engineId,
    quant: paths.quant,
    mtp: useMtp,
    running: parseQwen4Process(await psText()),
    variant: v,
    variantLabel: qwen4VariantLabel(v),
    contextMax: ctx,
    spec: qwen4SpecForContext(ctx, useMtp),
    specLabel: qwen4SpecLabel(ctx, useMtp),
    command: buildQwen4Command(paths, shards, plan, { variant: v, context: ctx }),
    arenaPlan: plan,
  };
}

export async function stopQwen4Process(pid) {
  const running = parseQwen4Process(await psText());
  if (!running || running.pid !== Number(pid)) {
    throw new Error('No Qwen4 engine process matches that PID.');
  }
  process.kill(running.pid, 'SIGTERM');
  return { stopped: running.pid };
}

// The serve child this host spawned from the GUI, if still alive. Its stdio
// pipes are held open here (stdout/stderr drained to a log file) so the
// engine stays resident while the app runs; when the host exits the pipes
// close and the serve loop drains and stops on EOF.
let serveChild = null;
let serveCollector = null;
let serveBusy = false;
let qwen4GenChain = Promise.resolve();

/**
 * One in-flight serve generation: collects `T <id>` token lines until
 * `DONE` (resolve) or `ERR` (reject). Pure apart from the callback, for
 * tests. onToken fires per generated token id.
 */
export function createQwen4Collector(onToken) {
  const c = {
    ids: [],
    resolve: null,
    reject: null,
    promise: null,
    push(line) {
      if (line.startsWith('T ')) {
        const id = Number(line.slice(2).trim());
        if (Number.isInteger(id)) { c.ids.push(id); onToken?.(id); }
      } else if (line.startsWith('DONE')) c.resolve?.(c.ids);
      else if (line.startsWith('ERR')) c.reject?.(new Error(line.trim()));
    },
  };
  c.promise = new Promise((res, rej) => { c.resolve = res; c.reject = rej; });
  return c;
}

// Long-lived Python tokenizer sidecar (JSON-lines RPC, serialized calls).
let tokenizerProc = null;
let tokenizerBuf = '';
let tokenizerSeq = 0;
let tokenizerChain = Promise.resolve();
const tokenizerWaiters = new Map();

function tokenizerClient() {
  const call = (obj) => new Promise((resolve, reject) => {
    const id = ++tokenizerSeq;
    tokenizerWaiters.set(id, { resolve, reject });
    tokenizerProc.stdin.write(JSON.stringify({ id, ...obj }) + '\n');
  });
  const rpc = (obj) => {
    const p = tokenizerChain.then(() => call(obj));
    tokenizerChain = p.catch(() => {});
    return p;
  };
  return {
    encode: async (text) => (await rpc({ op: 'encode', text })).ids,
    decode: async (ids) => (await rpc({ op: 'decode', ids })).text,
  };
}

let tokenizerPython = null;

/** The tokenizer needs the third-party `regex` module, which not every
 *  python3 on a Mac has (Homebrew's lacks it). Test candidates for real
 *  and cache the first that imports it: env override, bundled control
 *  python, Framework pythons, then PATH fallbacks. */
function pickTokenizerPython() {
  if (tokenizerPython) return tokenizerPython;
  const candidates = [];
  if (process.env.STRATA_PYTHON) candidates.push(process.env.STRATA_PYTHON);
  if (process.env.STRATA_CONTROL_DIR) candidates.push(join(process.env.STRATA_CONTROL_DIR, 'python', 'bin', 'python3'));
  const fw = '/Library/Frameworks/Python.framework/Versions';
  try { for (const v of readdirSync(fw).sort().reverse()) candidates.push(join(fw, v, 'bin', 'python3')); } catch { /* no framework python */ }
  candidates.push('python3', '/opt/homebrew/bin/python3', '/usr/bin/python3');
  for (const p of [...new Set(candidates)]) {
    try {
      if (spawnSync(p, ['-c', 'import regex'], { timeout: 15000 }).status === 0) return (tokenizerPython = p);
    } catch { /* try the next candidate */ }
  }
  return (tokenizerPython = candidates[0] || resolvePython({ env: process.env }).command);
}

function ensureTokenizer(ggufPath) {
  if (tokenizerProc && tokenizerProc.exitCode !== null) tokenizerProc = null;
  if (!tokenizerProc) {
    const script = join(dirname(fileURLToPath(import.meta.url)), 'qwen4-tokenizer-sidecar.py');
    const python = pickTokenizerPython();
    tokenizerProc = spawn(python, [script, ggufPath], { stdio: ['pipe', 'pipe', 'pipe'] });
    tokenizerBuf = '';
    tokenizerProc.stdout.on('data', (chunk) => {
      tokenizerBuf += chunk.toString();
      let nl;
      while ((nl = tokenizerBuf.indexOf('\n')) >= 0) {
        const line = tokenizerBuf.slice(0, nl); tokenizerBuf = tokenizerBuf.slice(nl + 1);
        if (!line.trim()) continue;
        try {
          const resp = JSON.parse(line);
          const w = tokenizerWaiters.get(resp.id);
          if (w) { tokenizerWaiters.delete(resp.id); if (resp.error) w.reject(new Error(resp.error)); else w.resolve(resp); }
        } catch { /* ignore malformed sidecar output */ }
      }
    });
    let errTail = '';
    tokenizerProc.stderr?.on('data', (c) => { errTail = (errTail + c.toString()).slice(-600); });
    const died = () => {
      tokenizerProc = null;
      const detail = errTail.trim() ? `: ${errTail.trim().slice(-300)}` : '';
      for (const w of tokenizerWaiters.values()) w.reject(new Error(`Qwen4 tokenizer sidecar died${detail}`));
      tokenizerWaiters.clear();
    };
    tokenizerProc.once('exit', died);
    tokenizerProc.once('error', died);
  }
  return tokenizerClient();
}

export async function launchQwen4({ mode, engine, variant, context } = {}) {
  const plan = qwen4ArenaPlan(mode);
  const paths = resolveQwen4Paths(engine);
  const v = pickQwen4Variant(variant);
  const ctx = pickQwen4Context(context);
  const useMtp = qwen4MtpEnabled(paths);
  const engineMeta = { engineId: paths.engineId, quant: paths.quant, mtp: useMtp, variant: v, contextMax: ctx, spec: qwen4SpecForContext(ctx, useMtp), specLabel: qwen4SpecLabel(ctx, useMtp) };
  if (serveChild && !serveChild.killed && serveChild.exitCode === null) {
    return { pid: serveChild.pid, alreadyRunning: true, arenaGb: plan.arenaGb, keepFreeGb: plan.keepFreeGb, mode: plan.mode, ...engineMeta };
  }
  const running = parseQwen4Process(await psText());
  if (running) return { pid: running.pid, alreadyRunning: true, arenaGb: plan.arenaGb, keepFreeGb: plan.keepFreeGb, mode: plan.mode, ...engineMeta };
  let shards = [];
  try {
    shards = (await listQwen4Shards(paths.shardsDir)).filter((n) => n.endsWith('.gguf')).sort();
  } catch { /* reported by the blocker below */ }
  const blocker = qwen4LaunchBlocker(paths, shards, {
    pack: existsSync(paths.packIndex),
    profile: existsSync(paths.profile),
    engine: existsSync(paths.engine),
    context: ctx,
  });
  if (blocker) throw new Error(blocker);

  const log = createWriteStream(join(tmpdir(), 'strats-qwen4-serve.log'), { flags: 'a' });
  const child = spawn(paths.engine, buildQwen4ServeArgs(paths, shards, { context: ctx }), {
    cwd: dirname(dirname(paths.engine)),
    env: {
      ...process.env,
      STRATA_METAL_PREFETCH: '6',
      STRATA_METAL_KEEP_FREE_GB: Number(plan.keepFreeGb).toFixed(1),
      STRATA_METAL_ARENA_GB: Number(plan.arenaGb).toFixed(1),
      ...(paths.engineId === 'fork' ? {
        STRATA_FORK_SKIP_HOST_DENSE: '1',
        STRATA_FORK_SKIP_HOST_HEAD: '1',
        STRATA_METAL_PREFETCH2: '0',
        STRATA_METAL_CLASS_WASTE: '0.15',
        // Stack bake (2026-12-12 sprint): IO4 replicated +6.8% varied; learned arena
        // profile tok/s-neutral, residency metrics better. Arena stays mode-derived.
        STRATA_METAL_IO_THREADS: '4',
        ...(existsSync(learnedProfilePath()) ? { STRATA_METAL_EXPERT_PROFILE: learnedProfilePath() } : {}),
        // Variant: 'a' (default) reads the experts-copy sidecar beside the
        // GGUF; 'control'/'b' are legacy options (CONTIG=0, B adds F16=1).
        ...qwen4VariantEnv(v),
      } : {}),
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  serveChild = child;
  let buf = '';
  child.stdout?.on('data', (chunk) => {
    log.write(chunk);
    buf += chunk.toString();
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
      if (serveCollector) serveCollector.push(line);
    }
  });
  child.stderr?.pipe(log, { end: false });
  const forget = () => {
    if (serveChild === child) serveChild = null;
    serveCollector?.reject?.(new Error('Qwen4 engine exited during generation'));
    serveCollector = null;
    serveBusy = false;
    log.end();
  };
  child.once('exit', forget);
  child.once('error', forget);
  return { pid: child.pid, alreadyRunning: false, arenaGb: plan.arenaGb, keepFreeGb: plan.keepFreeGb, mode: plan.mode, ...engineMeta };
}

/**
 * Chat with the resident Qwen4 serve child: ChatML-tokenizes the history
 * via the Python sidecar, sends GEN on the serve stdin, and streams
 * decoded deltas as tokens land (cumulative decode, �-tail held back).
 * Only the host-launched child can answer — an externally started engine
 * has no pipes here, so stop it and launch from the app/tstrat instead.
 */
async function streamQwen4ChatRun({ messages, maxNew = 1024, onDelta, signal } = {}) {
  if (!serveChild || serveChild.killed || serveChild.exitCode !== null) {
    throw new Error('Qwen4 is not running in this app session — launch it first (/launch qwen4), then just type to chat.');
  }

  const paths = resolveQwen4Paths();
  let shards = [];
  try { shards = (await listQwen4Shards(paths.shardsDir)).filter((n) => n.endsWith('.gguf')).sort(); } catch { /* handled below */ }
  const { shard1 } = pickShards(shards);
  if (!shard1) throw new Error('Qwen4 GGUF shard 1 (tokenizer) is missing.');

  const tok = ensureTokenizer(join(paths.shardsDir, shard1));
  const IM_START = 248045, IM_END = 248046;
  const ids = [];
  for (const m of messages ?? []) {
    const role = ['system', 'user', 'assistant'].includes(m.role) ? m.role : 'user';
    ids.push(IM_START, ...(await tok.encode(`${role}\n${String(m.content ?? '')}`)), IM_END, 198);
  }
  ids.push(IM_START, ...(await tok.encode('assistant\n')));

  serveBusy = true;
  const outIds = [];
  let prevText = '';
  const collector = createQwen4Collector(async (id) => {
    outIds.push(id);
    if (id === IM_END || signal?.aborted) return;
    try {
      const text = await tok.decode(outIds.filter((x) => x !== IM_END));
      if (text.endsWith('\uFFFD')) return; // split UTF-8 piece: wait for the next token
      if (text.length > prevText.length) {
        const d = text.slice(prevText.length);
        prevText = text;
        if (!signal?.aborted) onDelta?.(d);
      }
    } catch { /* streaming decode is best-effort; final decode below is authoritative */ }
  });
  serveCollector = collector;
  try {
    serveChild.stdin.write(`GEN ${Math.max(1, Number(maxNew) || 1024)} temperature=0 ${ids.join(',')}\n`);
    const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error('Qwen4 generation timed out (900 s)')), 900_000));
    const genIds = await Promise.race([collector.promise, timeout]);
    const clean = genIds.filter((x) => x !== IM_END);
    const full = await tok.decode(clean);
    if (full.length > prevText.length && !signal?.aborted) onDelta?.(full.slice(prevText.length));
    return full;
  } finally {
    if (serveCollector === collector) serveCollector = null;
    serveBusy = false;
  }
}

/**
 * Serialized chat entry point. The serve protocol handles one generation
 * at a time: calls queue behind the in-flight one instead of erroring.
 * Client abort (Ctrl-C in tstrat) stops the stream immediately, but the
 * generation keeps draining in the background so token lines never leak
 * into the next reply — the queue releases only at DONE.
 */
export async function streamQwen4Chat({ messages, maxNew = 1024, onDelta, signal } = {}) {
  if (!serveChild || serveChild.killed || serveChild.exitCode !== null) {
    throw new Error('Qwen4 is not running in this app session — launch it first (/launch qwen4), then just type to chat.');
  }
  const run = () => streamQwen4ChatRun({ messages, maxNew, onDelta, signal });
  const p = qwen4GenChain.then(run, run);
  qwen4GenChain = p.catch(() => {});
  if (!signal) return p;
  const aborted = new Promise((_, rej) => {
    const err = Object.assign(new Error('aborted'), { name: 'AbortError' });
    if (signal.aborted) rej(err);
    else signal.addEventListener('abort', () => rej(err), { once: true });
  });
  return Promise.race([p, aborted]);
}
