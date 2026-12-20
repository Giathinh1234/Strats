/** Wait helpers for Control's native model jobs. Kept free of host imports so the logic is testable. */

export interface WaitableNativeState {
  instances?: Array<{ id?: string; model?: string; apiModelId?: string; label?: string; status?: string }>;
  jobs?: Array<{ kind?: string; state?: string; model?: string; error?: string | null; summary?: string | null; startedAt?: string }>;
}

export interface WaitForNativeOptions {
  readState: () => Promise<WaitableNativeState | null>;
  timeoutMs?: number;
  pollMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  since?: number;
}

const sleepReal = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function waitForNativeModel(model: string, options: WaitForNativeOptions): Promise<WaitableNativeState> {
  const { readState, timeoutMs = 15 * 60_000, pollMs = 2000, now = Date.now, sleep = sleepReal, since = now() } = options;
  const deadline = now() + timeoutMs;
  for (;;) {
    const state = await readState();
    if (state) {
      const ready = (state.instances ?? []).find((instance) =>
        instance.status === 'ready' && (instance.id === model || instance.model === model || instance.apiModelId === model));
      if (ready) return state;
      const failed = [...(state.jobs ?? [])].reverse().find((job) => {
        if (job.kind !== 'load' || job.state !== 'error') return false;
        if (job.model !== model) return false;
        const started = Date.parse(job.startedAt ?? '');
        return !Number.isFinite(started) || started >= since - 5_000;
      });
      if (failed) throw new Error(failed.error || failed.summary || 'The model could not be loaded.');
    }
    if (now() >= deadline) throw new Error('The model is still loading. Check Models in a moment.');
    await sleep(pollMs);
  }
}
