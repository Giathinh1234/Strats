import { get, send } from './client';

export interface HarnessModel {
  id: string;
  label: string;
  status: string;
  loaded: boolean;
  installed: boolean;
  context: number | null;
}

export interface HarnessInfo {
  baseUrl: string;
  mcpUrl: string;
  apiKeyRequired: boolean;
  tools: boolean;
  autoStart: boolean;
  background?: boolean;
  hostOnly?: {
    enabled: boolean;
    kind?: string;
    reason?: string;
    detail?: string;
    memoryAccounting?: string;
    vramIsSystemBacked?: boolean;
    reportedVramGb?: number | null;
    reportedVramUsedGb?: number | null;
  };
  models: HarnessModel[];
  note?: string;
}

export async function fetchHarness(): Promise<HarnessInfo | null> {
  try {
    return await get<HarnessInfo>('/api/harness', 15_000);
  } catch {
    return null;
  }
}

export interface FineTuneOptions {
  mode?: 'quick' | 'thorough';
  use?: 'chat' | 'coding';
  goal?: 'speed' | 'room';
  name?: string;
}

/** Start Control's existing auto-tuner for an installed GGUF model. */
export async function startFineTune(model: string, options: FineTuneOptions = {}): Promise<unknown> {
  return send('POST', '/api/native/operations', {
    kind: 'autotune',
    args: {
      model,
      mode: options.mode ?? 'quick',
      use: options.use ?? 'chat',
      ...(options.goal === 'room' ? { resourceProfile: 'work' } : {}),
      ...(options.name ? { name: options.name } : {}),
    },
  }, 30_000);
}
