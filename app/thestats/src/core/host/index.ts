/**
 * Host API barrel. Domain modules own one slice each — client (transport),
 * health, setup (first-run import), chats (persistence), models (library +
 * native load/unload), guard (machine guard), chat (streaming) — and this
 * barrel keeps the historical `core/host` import path stable for callers.
 * New code may import from the domain module directly.
 */
export { HostError } from './client';
export { hostHealth, type HostHealth } from './health';
export { openExternal } from './external';

export interface ComponentUpdateCheck {
  checkedAt?: string;
  strata?: { installedVersion?: string | null; latestVersion?: string; status?: string; message?: string; details?: string; canInstall?: boolean; installPathWarning?: string | null };
  engine?: { installedVersion?: string | null; latestVersion?: string; status?: string; message?: string; details?: string; canInstall?: boolean; retry?: boolean };
}
export async function checkAppUpdates(): Promise<ComponentUpdateCheck | null> {
  try {
    const { get } = await import('./client');
    return await get<ComponentUpdateCheck>('/api/updates/check', 15000);
  } catch { return null; }
}
export async function startAppUpdate(seamless = true): Promise<any> {
  const { send } = await import('./client');
  return send('POST', '/api/native/operations', { kind: 'update-strata', args: { seamless } });
}

export { chooseSetupLink, setupLinkState, type SetupLinkMode, type SetupLinkState } from './setup';
export { deleteChat, listChats, readChat, saveChat, type HostChatFile, type HostChatMeta } from './chats';
export {
  cancelNativeOperation,
  installNativeModel,
  listModels,
  loadNativeModel,
  modelFolderTargets,
  nativeState,
  planModelsFolder,
  startModelsFolder,
  unloadNativeInstance,
  waitForNativeReady,
  type HostCatalog,
  type HostCatalogFamily,
  type HostCatalogSize,
  type HostModels,
  type HostModelVariant,
  type HostNativeJob,
  type HostNativeState,
  type ModelFolderInfo,
  type ModelsFolderPlan,
} from './models';
export { machineGuardState, setMachineGuardSettings, type MachineGuardState } from './guard';
export { launchQwen4, qwen4ContextRisk, qwen4EngineChoice, qwen4Status, setQwen4EngineChoice, stopQwen4, type Qwen4Context, type Qwen4ContextRisk, type Qwen4EngineId, type Qwen4EngineInfo, type Qwen4Launch, type Qwen4SpeedTip, type Qwen4Status, type Qwen4Variant } from './qwen4';
export { linkOpenCode, opencodeStatus, unlinkOpenCode, type OpenCodeLinkResult, type OpenCodeStatus } from './opencode';
export { stopChat, streamChat, streamQwen4Chat, type ChatFrame, type ChatRequest, type Qwen4ChatRequest } from './chat';
