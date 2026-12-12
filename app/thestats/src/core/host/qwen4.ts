import { get, send } from './client';

/**
 * Qwen4-35B-A3B custom-engine status. Qwen4 is not a Strata Control family,
 * so the host reports the local pack/shards/engine directly: `present`
 * when the files are on disk, `running` when the q4_lite engine process
 * is alive, and `command` is the exact measured run command (32k context,
 * 7.0 GB arena) the user can copy into a terminal.
 */
/** Launch variants: 'a' (default, experts-copy sidecar) plus the legacy
 *  'control' (plain GGUF reads) and 'b' (F16 rough math) options. */
export type Qwen4Variant = 'a' | 'control' | 'b';

export interface Qwen4Status {
  present: boolean;
  pack: boolean;
  shards: string[];
  profile: boolean;
  engine: boolean;
  enginePath?: string;
  quant?: string;
  variant?: Qwen4Variant;
  variantLabel?: string;
  running: { pid: number; contextMax: number | null } | null;
  command: string;
}

/** `null` when the host is offline or the status read fails. */
export async function qwen4Status(variant?: Qwen4Variant): Promise<Qwen4Status | null> {
  try {
    const qs = variant ? `?variant=${variant}` : '';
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
export async function launchQwen4(variant?: Qwen4Variant): Promise<Qwen4Launch> {
  return send<Qwen4Launch>('POST', '/api/qwen4/launch', variant ? { variant } : {}, 15_000);
}
