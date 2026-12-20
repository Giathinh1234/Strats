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
import { readFile as readFileP, stat as statP } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolvePython } from './python-resolver.mjs';
import { stratsDataRoot } from './model-directory-default.mjs';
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
  if (c === 'repo-metal') return { id: 'repo-metal', engine: join(home, 'strata', 'engine', 'build-metal-q4lite', 'strata') };
  if (envPath) return { id: envPath.includes('engine-fork') ? 'fork' : 'legacy', engine: envPath };
  return exists(forkDefault) ? { id: 'fork', engine: forkDefault } : { id: 'legacy', engine: legacyDefault };
}

/** Quant file sets. The fork preset was measured on Q4_K; legacy on Q2_K.
 *  Each engine prefers its own set and falls back to the other when the
 *  preferred pack/shards are absent. Pure apart from injectable exists. */
export function pickQwen4Files(home = homedir(), engineId = 'legacy', exists = existsSync) {
  const docs = stratsDataRoot({ home });
  const sets = {
    q2k: { pack: join(docs, 'packs', 'qwen4-q2k'), shardsDir: join(docs, 'qwen4-35b-a3b-q2k', 'UD-Q2_K_XL'), firstShard: 'Qwen4-35B-A3B-UD-Q2_K_XL-00001-of-00002.gguf' },
    q4k: { pack: join(docs, 'packs', 'qwen4-q4k'), shardsDir: join(docs, 'qwen4-35b-a3b-q4k', 'UD-Q4_K_XL'), firstShard: 'Qwen4-35B-A3B-UD-Q4_K_XL-00001-of-00002.gguf' },
  };
  const order = engineId === 'fork' || engineId === 'repo-metal' ? ['q4k', 'q2k'] : ['q2k', 'q4k'];
  for (const quant of order) {
    const s = sets[quant];
    // A pack with no shards beside it is not a launchable set: quality is
    // moot when the model files are gone. Check the concrete first shard
    // with stat only: readdirSync under Documents can block the whole host
    // behind a pending macOS permission prompt. The async shard listing in
    // qwen4Status still does the full directory scan with a timeout.
    if (exists(join(s.pack, 'index.txt')) && exists(join(s.shardsDir, s.firstShard))) return { quant, pack: s.pack, shardsDir: s.shardsDir };
  }
  const [first] = order;
  const s = sets[first];
  return { quant: first, pack: s.pack, shardsDir: s.shardsDir };
}

export function qwen4Paths(home = homedir(), { engineId = 'legacy', engine, files } = {}) {
  const docs = stratsDataRoot({ home });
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
 * Launch context + speculation depth (measured 2026-12-13, 10k and 50k tokens):
 * at ≤32k the MTP drafter with a deep spec 6 window and --spec-min-p 0.4 is
 * fastest: 21.4 tok/s on a fresh varied prompt and 19.7 tok/s with 10k tokens
 * loaded (spec 3 + MTP measured 17.3 tok/s at 10k). At 50k acceptance collapses
 * (0.595/draft) and spec 2 measured 11.40 tok/s vs spec 3's 10.48, so anything
 * longer still launches spec 2. Unknown contexts fall back to 262144 (256k is
 * the app default now; the KV cost is the user's call). Pure, for tests.
 */
export const QWEN4_CONTEXTS = [32768, 65536, 131072, 262144, 524288, 1048576];

export function pickQwen4Context(choice) {
  const n = Number(choice);
  return QWEN4_CONTEXTS.includes(n) ? n : 262144;
}

/** Metal int8 KV: 10,560 bytes per token (measured). */
export const QWEN4_KV_BYTES_PER_TOKEN = 10560;

/**
 * Honest risk for very long contexts. 512k and 1M are real model sizes
 * (the GGUF declares 1,048,576) and the launch path supports them, but the
 * Metal KV cache is ~5.2 GB at 512k and ~10.3 GB at 1M *before* weights,
 * arena or workspace — on this 16 GB Mac 1M leaves less than the arena
 * plan needs, so the engine is killed at first allocation. Callers show
 * this before launch and require an explicit confirmation. Pure, for tests.
 */
export function qwen4ContextRisk(context) {
  const ctx = pickQwen4Context(context);
  const kvGb = (ctx * QWEN4_KV_BYTES_PER_TOKEN) / 1073741824;
  if (ctx >= 1048576) {
    return {
      level: 'extreme',
      context: ctx,
      kvGb,
      label: '1M context — extreme',
      detail: `The int8 KV cache alone is about ${kvGb.toFixed(1)} GB, leaving far less than the arena plan needs before weights and workspace. The engine will almost certainly fail to allocate or be killed. Slow and dangerous: expect a failed launch, or heavy swap if it starts.`,
    };
  }
  if (ctx >= 524288) {
    return {
      level: 'heavy',
      context: ctx,
      kvGb,
      label: '512k context — slow and dangerous',
      detail: `The int8 KV cache alone is about ${kvGb.toFixed(1)} GB at launch, plus weights, arena and workspace. On this 16 GB Mac expect swap pressure, much slower decode, and a real chance the engine is killed under memory pressure.`,
    };
  }
  return null;
}

export function qwen4SpecForContext(context, useMtp) {
  return pickQwen4Context(context) > 32768 ? 2 : (useMtp ? 6 : 2);
}

/** --spec-min-p only rides launches that use the deep MTP window. */
export function qwen4SpecGate(context, useMtp) {
  return useMtp && pickQwen4Context(context) <= 32768 ? 0.4 : null;
}

export function qwen4SpecLabel(context, useMtp) {
  const ctx = pickQwen4Context(context);
  const size = ctx >= 1048576 ? '1M' : `${Math.round(ctx / 1024)}k`;
  if (ctx > 32768) return `spec 2 (long context ${size})`;
  return useMtp ? 'spec 6 + MTP, min-p 0.4' : 'spec 2';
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
 *   normal      arena = clamp(RAM-13, 3, 6)  (planned fits the ~RAM-8 cap;
 *                 a 2026-12-13 raise to RAM-10 was reverted same-day: at the
 *                 262k-context default the engine's planned footprint
 *                 (arena + ~7.3 GB held incl. KV) exceeded its cap and the
 *                 process was killed during arena fill)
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
    ? ` STRATA_METAL_STREAM=1 STRATA_FORK_SKIP_HOST_DENSE=1 STRATA_FORK_SKIP_HOST_HEAD=1 STRATA_METAL_PREFETCH2=0 STRATA_METAL_CLASS_WASTE=0.15 STRATA_METAL_IO_THREADS=4${existsSync(learnedProfilePath()) ? ` STRATA_METAL_EXPERT_PROFILE=${learnedProfilePath()}` : ''}${variantEnv}`
    : '';
  const mtpArgs = useMtp ? ` --mtp ${paths.mtpDir}` : '';
  const spec = String(qwen4SpecForContext(ctx, useMtp));
  const gate = qwen4SpecGate(ctx, useMtp);
  const gateArgs = gate != null ? ` --spec-min-p ${gate}` : '';
  const cacheArgs = paths.engineId === 'fork' ? ' --expert-cache 64' : '';
  return `cd ${engineDir} && STRATA_METAL_PREFETCH=6${forkEnv} STRATA_METAL_KEEP_FREE_GB=${Number(plan.keepFreeGb).toFixed(1)} STRATA_METAL_ARENA_GB=${Number(plan.arenaGb).toFixed(1)} ./${relExe} --pack ${paths.pack} --native ${join(paths.shardsDir, shard1)} --ple-gguf ${join(paths.shardsDir, shard2)} --expert-profile ${paths.profile} --max-context ${ctx} --mmap-experts --spec ${spec}${gateArgs}${cacheArgs} --prefill auto${mtpArgs} --tokens "760,6511,314,9338,369" --max-new 64 --greedy --stats`;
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
  const gate = qwen4SpecGate(ctx, useMtp);
  if (gate != null) args.push('--spec-min-p', String(gate));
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
      // Prefer a killable child over threadpool readdir on macOS: readdir
      // under Documents blocks its libuv worker while the TCC permission
      // prompt is unanswered, and the Promise.race timeout below cannot
      // reclaim that worker. A timed-out child is reaped instead.
      const list = process.platform === 'darwin'
        ? execFileP('/bin/ls', ['-1', dir], { timeout: 2200, maxBuffer: 4 * 1024 * 1024 }).then((r) => r.stdout.split('\n').filter(Boolean))
        : (await import('node:fs/promises')).readdir(dir);
      const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error('shards scan timed out')), 2500));
      const names = await Promise.race([list, timeout]);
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
  const learnedProfile = await qwen4LearnedProfileInfo();
  const envOverrides = {
    arenaGb: process.env.STRATA_METAL_ARENA_GB || null,
    keepFreeGb: process.env.STRATA_METAL_KEEP_FREE_GB || null,
  };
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
    contextRisk: qwen4ContextRisk(ctx),
    engines: await qwen4EngineInventoryCached(homedir(), paths.engine),
    learnedProfile,
    envOverrides,
    speedTips: qwen4SpeedTips({ engineId: paths.engineId, mtp: useMtp, contextMax: ctx, plan, learnedProfile, envOverrides }),
  };
}

// --- Engine inventory: every q4_lite engine installed on this Mac, its
// build/update state, the learned profile, and untried speed options.
// Read-only and degrade-safe: any failed probe becomes null/false, never a
// failed status call. The whole inventory is cached for 30 s (binaries are
// rebuilt rarely; hashes are the expensive part). IO is injectable for tests.

/** Every engine binary this app knows how to launch, wherever it lives. */
export function qwen4EngineCandidates(home = homedir()) {
  return [
    { id: 'fork', label: 'Fork · Metal q4_lite', path: join(home, 'strata-mac-engine', 'engine-fork', 'build-metal-q4lite', 'strata'), repoDir: null, sourceSubpath: null },
    { id: 'legacy', label: 'Legacy q4_lite', path: join(home, 'strata', 'engine', 'build-q4lite', 'strata'), repoDir: join(home, 'strata'), sourceSubpath: 'engine' },
    { id: 'repo-metal', label: 'Repo Metal build', path: join(home, 'strata', 'engine', 'build-metal-q4lite', 'strata'), repoDir: join(home, 'strata'), sourceSubpath: 'engine' },
  ];
}

async function defaultEngineStat(p) {
  try { const s = await statP(p); return { sizeBytes: s.size, mtimeMs: s.mtimeMs }; } catch { return null; }
}

async function defaultEngineSha(p) {
  try { return createHash('sha256').update(await readFileP(p)).digest('hex'); } catch { return null; }
}

async function defaultGitHead(dir, subpath) {
  try {
    const args = ['-C', dir, 'log', '-1', '--format=%h\t%ad\t%s', '--date=short'];
    if (subpath) args.push('--', subpath);
    const { stdout } = await execFileP('git', args, { timeout: 2000 });
    const [hash, date, subject] = stdout.trim().split('\t');
    if (!hash || !date) return null;
    let dirty = false;
    try {
      const s = await execFileP('git', ['-C', dir, 'status', '--porcelain', ...(subpath ? ['--', subpath] : [])], { timeout: 2000 });
      dirty = s.stdout.trim().length > 0;
    } catch { /* dirty unknown: leave false */ }
    return { hash, date, subject: subject || '', dirty };
  } catch { return null; }
}

/**
 * One entry per candidate engine: exists/size/built-date/short sha256,
 * which one is active, and (for repo-built engines) the source HEAD it was
 * presumably built from — `stale` when the binary predates that source.
 */
export async function qwen4EngineInventory(home = homedir(), activeEnginePath = '', io = {}) {
  const stat = io.stat || defaultEngineStat;
  const sha256 = io.sha256 || defaultEngineSha;
  const gitHead = io.gitHead || defaultGitHead;
  const repoCache = new Map();
  const out = [];
  for (const c of qwen4EngineCandidates(home)) {
    const st = await stat(c.path);
    let source = null;
    if (c.repoDir) {
      if (!repoCache.has(c.repoDir)) repoCache.set(c.repoDir, await gitHead(c.repoDir, c.sourceSubpath));
      source = repoCache.get(c.repoDir);
    }
    const headMs = source?.date ? Date.parse(`${source.date}T00:00:00`) : null;
    out.push({
      id: c.id,
      label: c.label,
      path: c.path,
      exists: Boolean(st),
      sizeBytes: st?.sizeBytes ?? null,
      modifiedAt: st ? new Date(st.mtimeMs).toISOString() : null,
      sha256: st ? ((await sha256(c.path)) || '').slice(0, 16) || null : null,
      active: Boolean(activeEnginePath) && c.path === activeEnginePath,
      repoDir: c.repoDir,
      source,
      stale: Boolean(st && headMs != null && st.mtimeMs < headMs),
    });
  }
  return out;
}

let engineInventoryCache = { at: 0, value: null, inflight: null };

async function qwen4EngineInventoryCached(home, activeEnginePath) {
  const now = Date.now();
  if (engineInventoryCache.value && now - engineInventoryCache.at < 30000) return engineInventoryCache.value;
  if (engineInventoryCache.inflight) return engineInventoryCache.inflight;
  const run = qwen4EngineInventory(home, activeEnginePath)
    .then((v) => { engineInventoryCache = { at: Date.now(), value: v, inflight: null }; return v; })
    .catch(() => []);
  engineInventoryCache.inflight = run;
  return run;
}

async function qwen4LearnedProfileInfo() {
  const path = learnedProfilePath();
  const st = await defaultEngineStat(path);
  return { path, exists: Boolean(st), sizeBytes: st?.sizeBytes ?? null, modifiedAt: st ? new Date(st.mtimeMs).toISOString() : null };
}

/**
 * Untried, honest speed options for the current launch setup. Only levers
 * that were never measured (or never shipped) appear here — measured
 * no-wins (AHEAD_BEFORE_WAIT, IO_THREADS=6, WIRE_ARENA) stay out. Pure.
 */
export function qwen4SpeedTips({ engineId, mtp, contextMax, plan, learnedProfile, envOverrides } = {}) {
  const tips = [];
  if (engineId === 'fork') {
    if (!mtp) {
      tips.push({
        id: 'mtp-off',
        title: 'MTP drafter is off',
        detail: 'With the blk.40 sidecar present, launches at ≤32k context use spec 6 + --spec-min-p 0.4 with MTP — 21.4 tok/s fresh and 19.7 tok/s with 10k loaded (measured 2026-12-13).',
      });
    }
  }
  if (learnedProfile && !learnedProfile.exists) {
    tips.push({
      id: 'learned-profile-missing',
      title: 'Train a learned expert profile',
      detail: `None at ${learnedProfile.path}. The fork engine then prefetches by recency only; a demand-trained profile may raise its byte-hit rate.`,
    });
  } else if (learnedProfile?.exists) {
    tips.push({
      id: 'learned-profile-retrain',
      title: 'Retrain the learned profile on broader prompts',
      detail: `Current profile built ${String(learnedProfile.modifiedAt || '').slice(0, 10)}. It was demand-counted on a narrow prompt set; retraining on varied text may help (untested).`,
    });
  }
  if (plan) {
    const ctx = pickQwen4Context(contextMax);
    if (ctx > 32768 && plan.arenaGb > 4) {
      tips.push({
        id: 'arena-long-context',
        title: 'Arena is large for this context length',
        detail: `Plan arena is ${plan.arenaGb} GB at ${ctx} tokens. The engine caps its planned footprint (arena plus ~7.3 GB held incl. KV at 256k); a 6.0 GB arena there was memory-killed. Keep arena ≤~4 GB above 32k context.`,
      });
    } else if (ctx <= 32768 && plan.arenaGb < 6.5) {
      tips.push({
        id: 'arena-32k',
        title: 'Raise arena toward 6.5 GB at 32k context',
        detail: `The measured stack used a 6.5 GB arena at 32k. Current plan: ${plan.arenaGb} GB (${plan.mode}).`,
      });
    }
  }
  if (envOverrides?.arenaGb) {
    tips.push({
      id: 'env-arena-override',
      title: 'Host environment overrides the arena plan',
      detail: `STRATA_METAL_ARENA_GB=${envOverrides.arenaGb} is set on the host process and wins over the mode plan when the engine launches.`,
    });
  }
  const ctxRisk = plan ? qwen4ContextRisk(contextMax) : null;
  if (ctxRisk) {
    tips.push({
      id: 'context-danger',
      title: ctxRisk.label,
      detail: ctxRisk.detail,
    });
  }
  return tips;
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
      // Parent env wins over the mode plan for the two plan-derived numbers,
      // so a host started with STRATA_METAL_ARENA_GB=… reproduces a benchmark
      // stack instead of silently launching the plan (invalid values fall
      // back to the plan).
      STRATA_METAL_KEEP_FREE_GB: Number.isFinite(parseFloat(process.env.STRATA_METAL_KEEP_FREE_GB)) ? process.env.STRATA_METAL_KEEP_FREE_GB : Number(plan.keepFreeGb).toFixed(1),
      STRATA_METAL_ARENA_GB: Number.isFinite(parseFloat(process.env.STRATA_METAL_ARENA_GB)) ? process.env.STRATA_METAL_ARENA_GB : Number(plan.arenaGb).toFixed(1),
      ...(paths.engineId === 'fork' ? {
        STRATA_METAL_STREAM: '1',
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

// --- Tool calling, in the model's own template format ---------------------
// The GGUF chat template puts a `# Tools` block in the system header and
// renders calls as XML:
//   <tool_call>\n<function={name}>\n<parameter={p}>\n{value}\n</parameter>\n</function>\n</tool_call>
// Tool results are role-`tool` turns; assistant history wraps reasoning in
// <think>...</think>. The helpers below mirror that template; the streaming
// parser also tolerates JSON-style <tool_call>{...}</tool_call> bodies.

const QWEN4_IM_START = 248045, QWEN4_IM_END = 248046, QWEN4_NL = 198;

function qwen4ContentText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((part) => {
    if (typeof part === 'string') return part;
    if (part && typeof part === 'object') return String(part.text ?? part.content ?? '');
    return '';
  }).join('');
  return content == null ? '' : String(content);
}

function qwen4ToolSpec(tool) {
  if (!tool || typeof tool !== 'object') return null;
  if (tool.type === 'function' && tool.function && typeof tool.function === 'object') return tool;
  if (tool.function && typeof tool.function === 'object') return { type: 'function', function: tool.function };
  if (typeof tool.name === 'string' && tool.name) return { type: 'function', function: tool };
  return null;
}

export function qwen4ToolsBlock(tools) {
  const specs = (Array.isArray(tools) ? tools : []).map(qwen4ToolSpec).filter(Boolean);
  if (!specs.length) return '';
  return [
    '# Tools',
    '',
    'You may call one or more functions to assist with the user query.',
    '',
    'You are provided with function signatures within <tools></tools> XML tags:',
    '<tools>',
    ...specs.map((s) => JSON.stringify(s)),
    '</tools>',
    '',
    'If you choose to call a function, use exactly this format:',
    '<tool_call>',
    '<function={function-name}>',
    '<parameter={parameter-name}>',
    '{parameter-value}',
    '</parameter>',
    '</function>',
    '</tool_call>',
  ].join('\n');
}

export function qwen4RenderToolCalls(toolCalls) {
  if (!Array.isArray(toolCalls)) return '';
  let out = '';
  for (const call of toolCalls) {
    if (!call || typeof call !== 'object') continue;
    const fn = (call.function && typeof call.function === 'object') ? call.function : call;
    const name = typeof fn.name === 'string' ? fn.name : '';
    if (!name) continue;
    let args = fn.arguments;
    if (typeof args === 'string') { try { args = JSON.parse(args); } catch { args = {}; } }
    if (!args || typeof args !== 'object' || Array.isArray(args)) args = {};
    out += `<tool_call>\n<function=${name}>\n`;
    for (const [k, v] of Object.entries(args)) {
      out += `<parameter=${k}>\n${typeof v === 'string' ? v : JSON.stringify(v)}\n</parameter>\n`;
    }
    out += '</function>\n</tool_call>';
  }
  return out;
}

function qwen4ParamValue(raw) {
  const v = String(raw).trim();
  if (v === '') return '';
  try { return JSON.parse(v); } catch { return v; }
}

export function parseQwen4ToolCallBody(body) {
  if (typeof body !== 'string' || !body.trim()) return null;
  const text = body.trim();
  if (text.startsWith('{')) {
    try {
      const obj = JSON.parse(text);
      if (obj && typeof obj.name === 'string' && obj.name) {
        let args = obj.arguments ?? {};
        if (typeof args === 'string') { try { args = JSON.parse(args); } catch { args = {}; } }
        if (!args || typeof args !== 'object' || Array.isArray(args)) args = {};
        return { name: obj.name, arguments: args };
      }
    } catch { /* fall through to the XML form */ }
  }
  const fn = text.match(/<function=([^>\s]+)>([\s\S]*?)<\/function>/);
  if (!fn) return null;
  const args = {};
  for (const m of fn[2].matchAll(/<parameter=([^>\s]+)>([\s\S]*?)<\/parameter>/g)) {
    args[m[1]] = qwen4ParamValue(m[2]);
  }
  return { name: fn[1], arguments: args };
}

/**
 * Streaming splitter for generated text: suppresses <think> spans, lifts
 * <tool_call> blocks out as {name, arguments} events, and passes everything
 * else through as text. Partial tags at chunk boundaries are held back
 * until the next chunk (or flush) resolves them.
 */
export function createQwen4ToolParser({ onText, onToolCall, startInThink = false } = {}) {
  const THINK_OPEN = '<think>', THINK_CLOSE = '</think>', TOOL_OPEN = '<tool_call>', TOOL_CLOSE = '</tool_call>';
  let mode = startInThink ? 'think' : 'text';
  let buf = '';
  let toolBuf = '';
  const holdback = (s, tags) => {
    let hold = 0;
    for (const tag of tags) {
      const max = Math.min(s.length, tag.length - 1);
      for (let n = max; n > 0; n--) {
        if (s.endsWith(tag.slice(0, n))) { hold = Math.max(hold, n); break; }
      }
    }
    return hold;
  };
  const emitCall = (raw) => {
    const call = parseQwen4ToolCallBody(raw);
    if (call) onToolCall?.(call);
    else onText?.(TOOL_OPEN + raw);
  };
  const drain = (final) => {
    for (;;) {
      if (mode === 'think') {
        const i = buf.indexOf(THINK_CLOSE);
        if (i < 0) {
          if (final) buf = '';
          else { const h = holdback(buf, [THINK_CLOSE]); buf = buf.slice(buf.length - h); }
          return;
        }
        buf = buf.slice(i + THINK_CLOSE.length);
        mode = 'text';
        continue;
      }
      if (mode === 'tool') {
        const i = buf.indexOf(TOOL_CLOSE);
        if (i < 0) {
          toolBuf += buf; buf = '';
          if (final) { const raw = toolBuf; toolBuf = ''; mode = 'text'; emitCall(raw); }
          return;
        }
        toolBuf += buf.slice(0, i);
        buf = buf.slice(i + TOOL_CLOSE.length);
        const raw = toolBuf; toolBuf = '';
        mode = 'text';
        emitCall(raw);
        continue;
      }
      const iThink = buf.indexOf(THINK_OPEN), iTool = buf.indexOf(TOOL_OPEN);
      let idx = -1, kind = null;
      if (iThink >= 0 && (iTool < 0 || iThink < iTool)) { idx = iThink; kind = 'think'; }
      else if (iTool >= 0) { idx = iTool; kind = 'tool'; }
      if (idx < 0) {
        if (final) { if (buf) onText?.(buf); buf = ''; }
        else {
          const h = holdback(buf, [THINK_OPEN, TOOL_OPEN]);
          if (buf.length - h > 0) { onText?.(buf.slice(0, buf.length - h)); buf = buf.slice(buf.length - h); }
        }
        return;
      }
      if (idx > 0) onText?.(buf.slice(0, idx));
      if (kind === 'think') { buf = buf.slice(idx + THINK_OPEN.length); mode = 'think'; }
      else { buf = buf.slice(idx + TOOL_OPEN.length); mode = 'tool'; toolBuf = ''; }
    }
  };
  return {
    push(text) { if (text) { buf += text; drain(false); } },
    flush() { drain(true); },
  };
}

/**
 * Prompt assembly as token ops ({id} for specials, {text} to encode): the
 * no-tools path is byte-identical to the historical inline builder; with
 * tools it follows the model's chat template (effort header + tools block,
 * `tool` turns, assistant <think>+XML calls, generation opens <think>).
 */
export function buildQwen4PromptOps(messages, { tools } = {}) {
  const list = Array.isArray(messages) ? messages : [];
  const ops = [];
  const turn = (role, text) => { ops.push({ id: QWEN4_IM_START }, { text: `${role}\n${text}` }, { id: QWEN4_IM_END }, { id: QWEN4_NL }); };
  const block = qwen4ToolsBlock(tools);
  if (!block) {
    for (const m of list) {
      const role = ['system', 'user', 'assistant'].includes(m?.role) ? m.role : 'user';
      turn(role, String(m?.content ?? ''));
    }
    ops.push({ id: QWEN4_IM_START }, { text: 'assistant\n' });
    return ops;
  }
  turn('system', `Reasoning effort is set to high.\n\n${block}`);
  for (const m of list) {
    if (!m || typeof m !== 'object') continue;
    const role = m.role === 'developer' ? 'system' : m.role;
    if (role === 'system' || role === 'user') turn(role, qwen4ContentText(m.content));
    else if (role === 'assistant') {
      const reasoning = qwen4ContentText(m.reasoning_content ?? m.reasoning).trim();
      const content = qwen4ContentText(m.content).trim();
      turn('assistant', `<think>${reasoning}</think>${content}${qwen4RenderToolCalls(m.tool_calls)}`);
    } else if (role === 'tool') turn('tool', `${qwen4ContentText(m.content)}\n`);
    else turn('user', qwen4ContentText(m.content));
  }
  ops.push({ id: QWEN4_IM_START }, { text: 'assistant\n<think>' });
  return ops;
}

/**
 * Chat with the resident Qwen4 serve child: ChatML-tokenizes the history
 * via the Python sidecar, sends GEN on the serve stdin, and streams
 * decoded deltas as tokens land (cumulative decode, �-tail held back).
 * Only the host-launched child can answer — an externally started engine
 * has no pipes here, so stop it and launch from the app/tstrat instead.
 */
async function streamQwen4ChatRun({ messages, maxNew = 1024, onDelta, signal, tools, onToolCall } = {}) {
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
  for (const op of buildQwen4PromptOps(messages ?? [], { tools })) {
    if (op.id != null) ids.push(op.id);
    else ids.push(...(await tok.encode(op.text)));
  }
  // With tools, generation opens inside <think> (template): route decoded
  // deltas through the splitter so reasoning stays hidden and <tool_call>
  // blocks surface as structured calls instead of raw text.
  const parser = qwen4ToolsBlock(tools)
    ? createQwen4ToolParser({ startInThink: true, onText: (t) => { if (!signal?.aborted) onDelta?.(t); }, onToolCall })
    : null;
  const emitDelta = (d) => { if (parser) parser.push(d); else if (!signal?.aborted) onDelta?.(d); };

  serveBusy = true;
  let prevText = '';
  // Incremental streaming decode: decode only newly arrived ids, batched
  // through a serialized chain — never the whole prefix. (The previous
  // decode-everything-per-token path was O(n^2) tokenizer RPC work stealing
  // cores from the engine's I/O threads on long outputs.) Tokenizer decode
  // is byte-concatenation, so a batch ending on a clean UTF-8 boundary is
  // exactly the next slice of the full decode; a trailing U+FFFD means a
  // multi-byte piece is split across tokens, so requeue and wait. The
  // final full decode below stays authoritative for any held-back tail.
  let decodeChain = Promise.resolve();
  let pendingIds = [];
  const collector = createQwen4Collector((id) => {
    if (id === IM_END || signal?.aborted) return;
    pendingIds.push(id);
    decodeChain = decodeChain.then(async () => {
      if (!pendingIds.length) return;
      const batch = pendingIds;
      pendingIds = [];
      try {
        const text = await tok.decode([...batch]);
        if (text.endsWith('\uFFFD')) { pendingIds = [...batch, ...pendingIds]; return; }
        if (text) { prevText += text; emitDelta(text); }
      } catch { pendingIds = [...batch, ...pendingIds]; /* best-effort; final decode below is authoritative */ }
    });
  });
  serveCollector = collector;
  try {
    serveChild.stdin.write(`GEN ${Math.max(1, Number(maxNew) || 1024)} temperature=0 ${ids.join(',')}\n`);
    const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error('Qwen4 generation timed out (900 s)')), 900_000));
    const genIds = await Promise.race([collector.promise, timeout]);
    const clean = genIds.filter((x) => x !== IM_END);
    const full = await tok.decode(clean);
    if (full.length > prevText.length && !signal?.aborted) emitDelta(full.slice(prevText.length));
    if (parser && !signal?.aborted) parser.flush();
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
 *
 * loop (1-4, default 1): iterative self-refine passes for harder tasks.
 * Intermediate passes generate silently; only the final pass streams
 * deltas. This reuses the resident engine (no extra spawn, no extra SSD
 * reads beyond normal generation) so decode speed stays at engine rate.
 */
export async function streamQwen4Chat({ messages, maxNew = 1024, loop = 1, onDelta, onStatus, signal, tools, onToolCall } = {}) {
  if (!serveChild || serveChild.killed || serveChild.exitCode !== null) {
    throw new Error('Qwen4 is not running in this app session — launch it first (/launch qwen4), then just type to chat.');
  }
  const passes = Math.max(1, Math.min(4, Math.floor(Number(loop) || 1)));
  // Safety: cap generation size per pass (protects long runaway loops) and
  // keep intermediate drafts bounded so loop cost stays predictable.
  const cap = Math.max(64, Math.min(4096, Math.floor(Number(maxNew) || 1024)));
  const draftCap = Math.min(cap, 768);
  const run = async () => {
    let msgs = Array.isArray(messages) ? messages : [];
    let last = '';
    for (let i = 0; i < passes; i++) {
      if (signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
      // Safety: before non-first passes, stop if the system swap is already
      // in the danger zone (same spirit as engine-spawn guard: avoid pressure).
      if (i > 0) {
        try {
          const { stdout } = await execFileP('sysctl', ['vm.swapusage'], { timeout: 2000 });
          const m = String(stdout).match(/used = ([0-9.]+)M/);
          const usedMb = m ? Number(m[1]) : 0;
          if (usedMb >= 1600) throw new Error(`Swap is high (${usedMb.toFixed(0)} MB used) — stopping the loop to protect the system. The last draft is kept.`);
        } catch (e) {
          if (String(e?.message || '').includes('Swap is high')) throw e;
          /* if swap check fails, continue — don't block on a probe error */
        }
      }
      const final = i === passes - 1;
      if (!final) onStatus?.({ type: 'status', phase: 'refining', pass: i + 1, passes, text: `Refining draft (${i + 1}/${passes})…` });
      else if (passes > 1) onStatus?.({ type: 'status', phase: 'refining', pass: i + 1, passes, text: `Writing final answer (${i + 1}/${passes})…` });
      const text = await streamQwen4ChatRun({
        messages: msgs,
        maxNew: final ? cap : draftCap,
        onDelta: final ? onDelta : undefined,
        signal,
        tools: final ? tools : undefined,
        onToolCall: final ? onToolCall : undefined,
      });
      last = typeof text === 'string' ? text : '';
      if (!final) {
        msgs = [
          ...msgs,
          { role: 'assistant', content: last },
          { role: 'user', content: 'Review your previous answer carefully. Fix mistakes, missing steps, and unclear reasoning. Then give only the improved final answer.' },
        ];
      }
    }
    return last;
  };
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
