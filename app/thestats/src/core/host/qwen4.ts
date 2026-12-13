import { get, send } from './client';

/**
 * Qwen4-35B-A3B custom-engine status. Qwen4 is not a Control family,
 * so the host reports the local pack/shards/engine directly: `present`
 * when the files are on disk, `running` when the q4_lite engine process
 * is alive, and `command` is the exact measured run command for the
 * selected launch context (256k default) the user can copy into a terminal.
 * Long contexts (64k/128k) launch with spec 2 — measured +9% at 50k tokens.
 */
/** Launch variants: 'a' (default, experts-copy sidecar) plus the legacy
 *  'control' (plain GGUF reads) and 'b' (F16 rough math) options. */
export type Qwen4Variant = 'a' | 'control' | 'b';

/** Launch context sizes. Above 32k the host launches spec 2 (measured
 *  faster at 50k tokens); 32k uses a spec 6 + MTP window gated at
 *  --spec-min-p 0.4 (21.4 tok/s fresh, 19.7 tok/s with 10k loaded). */
export type Qwen4Context = 32768 | 65536 | 131072 | 262144 | 524288 | 1048576;

/** Metal int8 KV, measured. */
const QWEN4_KV_BYTES_PER_TOKEN = 10560;

export interface Qwen4ContextRisk {
  level: 'heavy' | 'extreme';
  context: number;
  kvGb: number;
  label: string;
  detail: string;
}

/**
 * Same rule the host applies before launch (server/qwen4-status.mjs is the
 * source of truth and is unit-tested): 512k and 1M are valid model sizes but
 * the KV cache alone is ~5.2 / ~10.3 GB. Computed here too so the warning
 * appears the moment the choice is made, not after the status round-trip.
 */
export function qwen4ContextRisk(context: number): Qwen4ContextRisk | null {
  if (!Number.isFinite(context) || context < 524288) return null;
  const kvGb = (context * QWEN4_KV_BYTES_PER_TOKEN) / 1073741824;
  if (context >= 1048576) {
    return {
      level: 'extreme',
      context,
      kvGb,
      label: '1M context — extreme',
      detail: `The int8 KV cache alone is about ${kvGb.toFixed(1)} GB, leaving less than the arena plan needs. The engine will almost certainly fail to allocate or be killed. Expect a failed launch, or heavy swap if it starts.`,
    };
  }
  return {
    level: 'heavy',
    context,
    kvGb,
    label: '512k context — slow and dangerous',
    detail: `The int8 KV cache alone is about ${kvGb.toFixed(1)} GB at launch. Expect swap pressure, much slower decode, and a real chance the engine is killed.`,
  };
}

/** One engine binary installed on this Mac (host inventory). `stale` when
 *  the binary predates its repo's latest engine-source commit. */
export interface Qwen4EngineInfo {
  id: string;
  label: string;
  path: string;
  exists: boolean;
  sizeBytes: number | null;
  modifiedAt: string | null;
  sha256: string | null;
  active: boolean;
  repoDir: string | null;
  source: { hash: string; date: string; subject: string; dirty: boolean } | null;
  stale: boolean;
}

/** An untried speed option for the current launch setup (host-computed). */
export interface Qwen4SpeedTip {
  id: string;
  title: string;
  detail: string;
}

export interface Qwen4Status {
  present: boolean;
  pack: boolean;
  shards: string[];
  profile: boolean;
  engine: boolean;
  enginePath?: string;
  engineId?: string;
  mtp?: boolean;
  arenaPlan?: { mode: string; ramGb: number; arenaGb: number; keepFreeGb: number; plannedGb: number };
  quant?: string;
  variant?: Qwen4Variant;
  variantLabel?: string;
  contextMax?: number;
  spec?: number;
  specLabel?: string;
  running: { pid: number; contextMax: number | null } | null;
  command: string;
  engines?: Qwen4EngineInfo[];
  learnedProfile?: { path: string; exists: boolean; sizeBytes: number | null; modifiedAt: string | null };
  speedTips?: Qwen4SpeedTip[];
  contextRisk?: Qwen4ContextRisk | null;
}

/** `null` when the host is offline or the status read fails. */
export async function qwen4Status(variant?: Qwen4Variant, context?: Qwen4Context, engine?: Qwen4EngineId): Promise<Qwen4Status | null> {
  try {
    const params = new URLSearchParams();
    if (variant) params.set('variant', variant);
    if (context) params.set('context', String(context));
    if (engine) params.set('engine', engine);
    const qs = params.toString() ? `?${params.toString()}` : '';
    const value = await get<Qwen4Status>(`/api/qwen4/status${qs}`, 8000);
    return value && typeof value.present === 'boolean' ? value : null;
  } catch {
    return null;
  }
}

/** Stop the matched custom-engine process (re-verified host-side by PID + command line). */
export async function stopQwen4(pid: number): Promise<unknown> {
  return send('POST', '/api/qwen4/stop', { pid }, 10_000);
}

export interface Qwen4Launch {
  pid: number;
  alreadyRunning: boolean;
}

/** Launch the custom engine from the GUI (host spawns it in serve mode with fixed args). */
export async function launchQwen4(variant?: Qwen4Variant, context?: Qwen4Context, engine?: Qwen4EngineId): Promise<Qwen4Launch> {
  const body: { variant?: Qwen4Variant; context?: Qwen4Context; engine?: Qwen4EngineId } = {};
  if (variant) body.variant = variant;
  if (context) body.context = context;
  if (engine) body.engine = engine;
  return send<Qwen4Launch>('POST', '/api/qwen4/launch', body, 15_000);
}

/** Installed engine ids the host can launch. `null` = host's automatic pick. */
export type Qwen4EngineId = 'fork' | 'legacy' | 'repo-metal';

const ENGINE_CHOICE_KEY = 'strats.qwen4.engine';

/** The engine this app launches, remembered across restarts. */
export function qwen4EngineChoice(): Qwen4EngineId | null {
  try {
    const value = localStorage.getItem(ENGINE_CHOICE_KEY);
    return value === 'fork' || value === 'legacy' || value === 'repo-metal' ? value : null;
  } catch {
    return null;
  }
}

export function setQwen4EngineChoice(engine: Qwen4EngineId): void {
  try { localStorage.setItem(ENGINE_CHOICE_KEY, engine); } catch { /* storage unavailable: auto pick */ }
}
