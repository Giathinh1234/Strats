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
 *  faster at 50k tokens); 32k keeps spec 3 + MTP. */
export type Qwen4Context = 32768 | 65536 | 131072 | 262144;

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
}

/** `null` when the host is offline or the status read fails. */
export async function qwen4Status(variant?: Qwen4Variant, context?: Qwen4Context): Promise<Qwen4Status | null> {
  try {
    const params = new URLSearchParams();
    if (variant) params.set('variant', variant);
    if (context) params.set('context', String(context));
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
export async function launchQwen4(variant?: Qwen4Variant, context?: Qwen4Context): Promise<Qwen4Launch> {
  const body: { variant?: Qwen4Variant; context?: Qwen4Context } = {};
  if (variant) body.variant = variant;
  if (context) body.context = context;
  return send<Qwen4Launch>('POST', '/api/qwen4/launch', body, 15_000);
}
