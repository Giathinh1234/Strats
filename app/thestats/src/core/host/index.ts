/**
 * Host API barrel. Domain modules own one slice each — client (transport),
 * health, setup (first-run import), chats (persistence), models (library +
 * native load/unload), guard (machine guard), chat (streaming) — and this
 * barrel keeps the historical `core/host` import path stable for callers.
 * New code may import from the domain module directly.
 */
export { HostError } from './client';
export { hostHealth, type HostHealth } from './health';
export { chooseSetupLink, setupLinkState, type SetupLinkMode, type SetupLinkState } from './setup';
export { deleteChat, listChats, readChat, saveChat, type HostChatFile, type HostChatMeta } from './chats';
export {
  listModels,
  loadNativeModel,
  nativeState,
  unloadNativeInstance,
  type HostModels,
  type HostModelVariant,
  type HostNativeState,
} from './models';
export { machineGuardState, setMachineGuardSettings, type MachineGuardState } from './guard';
export { launchQwen4, qwen4ContextRisk, qwen4EngineChoice, qwen4Status, setQwen4EngineChoice, stopQwen4, type Qwen4Context, type Qwen4ContextRisk, type Qwen4EngineId, type Qwen4EngineInfo, type Qwen4Launch, type Qwen4SpeedTip, type Qwen4Status, type Qwen4Variant } from './qwen4';
export { linkOpenCode, opencodeStatus, unlinkOpenCode, type OpenCodeLinkResult, type OpenCodeStatus } from './opencode';
export { stopChat, streamChat, streamQwen4Chat, type ChatFrame, type ChatRequest, type Qwen4ChatRequest } from './chat';
