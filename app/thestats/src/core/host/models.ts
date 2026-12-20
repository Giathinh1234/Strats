import { get, send } from './client';
import { waitForNativeModel, type WaitableNativeState } from './native-wait';

export interface HostModelVariant {
  id: string;
  name?: string;
  family?: string;
  quant?: string;
  label?: string;
  params?: string;
  blurb?: string;
  diskGb?: number;
  contextMax?: number;
  minMemoryGb?: number;
  state?: string;
  role?: string;
  designOnly?: boolean;
}

export interface HostModels {
  mode?: string;
  current?: string | null;
  loaded?: string | null;
  variants?: HostModelVariant[];
}

export async function listModels(): Promise<HostModels | null> {
  try {
    return await get<HostModels>('/api/models', 15_000);
  } catch {
    return null;
  }
}

export interface HostCatalogSize {
  id: string;
  model: string;
  about?: string;
  download_gb?: number;
  ram_needed_gb?: number;
  fit_gb?: number | null;
  on_this_pc?: boolean | string | null;
  installed?: boolean;
  experimental?: boolean;
  images?: boolean;
  imagesCapable?: boolean;
  needsNewerEngine?: boolean;
  local_files_path?: string;
}

export interface HostCatalogFamily {
  family: string;
  title: string;
  about?: string;
  experimental?: boolean;
  images?: boolean;
  sizes: HostCatalogSize[];
}

export interface HostCatalog {
  families: HostCatalogFamily[];
  contexts?: number[];
  recommendation?: { family: string | null; model: string | null; context?: number; why?: string };
  context_note?: string;
}

export interface HostNativeState {
  available?: boolean;
  summary?: string;
  error?: string;
  instances?: Array<{
    id: string;
    model?: string;
    variantId?: string;
    apiModelId?: string;
    label?: string;
    status?: string;
    context?: { maxTokens?: number; usedTokens?: number };
  }>;
  defaultId?: string | null;
  jobs?: Array<{
    id?: string;
    kind?: string;
    state?: string;
    summary?: string | null;
    error?: string | null;
    model?: string;
    startedAt?: string;
  }>;
  catalog?: HostCatalog | null;
  installed?: {
    models?: Array<{
      model: string;
      model_name?: string;
      diskGb?: number;
      context?: number;
      ready?: boolean;
      backend?: string;
      lowRamMode?: string;
    }>;
  } | null;
}

export type HostNativeJob = NonNullable<HostNativeState['jobs']>[number];

export async function nativeState(): Promise<HostNativeState | null> {
  try {
    // The cold native read builds the full catalog via Control; 8 s was
    // timing out during model loads and bouncing the UI onto demo rows.
    return await get<HostNativeState>('/api/native', 30_000);
  } catch {
    return null;
  }
}

export async function loadNativeModel(model: string): Promise<unknown> {
  return send('POST', '/api/native/operations', { kind: 'load', args: { model } }, 30_000);
}

/** Follow a Control load until the model is ready, its load fails, or the wait times out. */
export async function waitForNativeReady(
  model: string,
  options: { readState?: () => Promise<WaitableNativeState | null>; timeoutMs?: number; pollMs?: number } = {},
): Promise<HostNativeState> {
  return await waitForNativeModel(model, {
    readState: options.readState ?? nativeState,
    timeoutMs: options.timeoutMs,
    pollMs: options.pollMs,
    since: Date.now(),
  }) as HostNativeState;
}

export interface ModelFolderInfo {
  current: string | null;
  strats: string;
  strata: string;
}

export interface ModelsFolderPlan {
  cancelled?: boolean;
  plan?: {
    current?: string;
    folder?: string;
    models?: Array<{ group?: string; name?: string; bytes?: number }>;
    choices?: Record<string, { possible?: boolean; reason?: string }>;
    issue?: { message?: string; details?: string };
  };
}

export async function modelFolderTargets(): Promise<ModelFolderInfo | null> {
  try {
    const info = await get<ModelFolderInfo>('/api/native/models-folder', 15_000);
    return info?.strats && info?.strata ? info : null;
  } catch {
    return null;
  }
}

export async function planModelsFolder(path: string): Promise<ModelsFolderPlan> {
  return send('POST', '/api/native/models-folder/plan', { path }, 30_000);
}

export async function startModelsFolder(path: string, options: { choice?: string; stopRunning?: boolean } = {}): Promise<unknown> {
  return send('POST', '/api/native/models-folder/start', {
    path,
    choice: options.choice ?? 'move',
    stopRunning: options.stopRunning ?? true,
  }, 30_000);
}

/** Install a catalog model version through the native Control operation. */
export async function installNativeModel(family: string, model: string, options?: { context?: number; vision?: boolean }): Promise<unknown> {
  return send('POST', '/api/native/operations', { kind: 'install', args: { family, model, ...options } }, 30_000);
}

/** Cancel a running native operation by its job id. */
export async function cancelNativeOperation(id: string): Promise<unknown> {
  return send('POST', `/api/native/operations/${encodeURIComponent(id)}/cancel`, {}, 10_000);
}

/** Unload a loaded native instance by its instance id. */
export async function unloadNativeInstance(instanceId: string): Promise<unknown> {
  return send('POST', `/api/native/instances/${encodeURIComponent(instanceId)}/unload`, {}, 60_000);
}
