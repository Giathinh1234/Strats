import type { ModelInfo } from '../../core/types';
import type {
  HostCatalogFamily,
  HostCatalogSize,
  HostNativeJob,
  HostNativeState,
  MachineGuardState,
} from '../../core/host';

export interface ModelVersion {
  key: string;
  generationId: string;
  generationLabel: string;
  family: string;
  familyTitle: string;
  model: string;
  id: string;
  label: string;
  source: string;
  about: string;
  downloadGb: number;
  fit: ModelInfo['fit'];
  installed: boolean;
  ready: boolean;
  instanceId?: string;
  job?: HostNativeJob;
  needsNewerEngine: boolean;
}

export interface ModelGeneration {
  id: string;
  label: string;
  versions: ModelVersion[];
}

export interface LoadPolicy {
  autoLoad: boolean;
  manualAllowed: boolean;
  warning: string | null;
}

const GENERATION_LABELS: Record<string, string> = {
  'qwen4-35b-a3b': 'Qwen4',
  'inkling-2-mini': 'Inkling 2 Mini',
  'hy4-flash': 'Hy4 Flash',
  'ling-3.2-air': 'Ling 3.2 Air',
};

const GENERATION_IDS: Record<string, string> = {
  Qwen4: 'qwen4',
  'Qwen3.8 Flash Next': 'qwen3.8-flash-next',
  'Inkling 2 Mini': 'inkling-2-mini',
  'Hy4 Flash': 'hy4-flash',
  'Ling 3.2 Air': 'ling-3.2-air',
};

const GENERATION_ORDER = ['qwen4', 'qwen3.8-flash-next', 'inkling-2-mini', 'hy4-flash', 'ling-3.2-air'];
const OTHER_INSTALLED = 'other-installed';

function cleanTitle(title: string): string {
  return title
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function fallbackFamilyTitle(key: string): string {
  return key.replace(/[-_]+/g, ' ').trim();
}

export function generationLabel(family: HostCatalogFamily): string {
  const known = GENERATION_LABELS[family.family];
  if (known) return known;
  const title = cleanTitle(family.title ?? '');
  if (['qwen', 'unsloth', 'gyro'].includes(family.family) && /^qwen\s*3\.8/i.test(title)) {
    return 'Qwen3.8 Flash Next';
  }
  return title || fallbackFamilyTitle(family.family);
}

function generationIdFor(label: string): string {
  const known = GENERATION_IDS[label];
  if (known) return known;
  const id = label
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return id || 'other';
}

function generationRank(id: string): number {
  if (id === OTHER_INSTALLED) return 1000;
  const index = GENERATION_ORDER.indexOf(id);
  return index >= 0 ? index : GENERATION_ORDER.length;
}

function sourceLabel(family: HostCatalogFamily): string {
  if (family.family === 'qwen' || family.family === 'gyro') return 'base';
  if (family.family === 'unsloth') return 'Unsloth';
  return family.title?.trim() || family.family;
}

function fitFromGb(gb: number | null | undefined, onThisPc?: boolean | string | null): ModelInfo['fit'] {
  if (onThisPc === false) return 'too-big';
  if (typeof onThisPc === 'string' && onThisPc.trim().toLowerCase().startsWith('does not fit')) return 'too-big';
  if (typeof gb !== 'number' || !Number.isFinite(gb)) return 'fits';
  if (gb <= 12) return 'fits';
  if (gb <= 17) return 'tight';
  return 'too-big';
}

function newestJob(jobs: HostNativeJob[] | undefined, model: string): HostNativeJob | undefined {
  if (!jobs?.length) return undefined;
  let best: HostNativeJob | undefined;
  let bestTime = -Infinity;
  for (const job of jobs) {
    if (job.model !== model) continue;
    const time = job.startedAt ? Date.parse(job.startedAt) : Number.NaN;
    const score = Number.isFinite(time) ? time : 0;
    if (!best || score >= bestTime) {
      best = job;
      bestTime = score;
    }
  }
  return best;
}

function instanceIdFor(native: HostNativeState | null, model: string): string | undefined {
  return native?.instances?.find((instance) => instance.model === model)?.id;
}

function catalogVersion(native: HostNativeState | null, family: HostCatalogFamily, size: HostCatalogSize): ModelVersion {
  const label = generationLabel(family);
  const generationId = generationIdFor(label);
  const installedRow = native?.installed?.models?.find((entry) => entry.model === size.id);
  const installed = Boolean(installedRow || size.installed);
  const ready = Boolean(installedRow?.ready);
  const job = newestJob(native?.jobs, size.id);
  const version: ModelVersion = {
    key: `${family.family}:${size.id}`,
    generationId,
    generationLabel: label,
    family: family.family,
    familyTitle: family.title ?? '',
    model: size.model,
    id: size.id,
    label: size.model || size.id,
    source: sourceLabel(family),
    about: size.about ?? '',
    downloadGb: size.download_gb ?? 0,
    fit: fitFromGb(size.fit_gb ?? size.ram_needed_gb ?? null, size.on_this_pc),
    installed,
    ready,
    needsNewerEngine: Boolean(size.needsNewerEngine),
  };
  const instanceId = instanceIdFor(native, size.id);
  if (instanceId) version.instanceId = instanceId;
  if (job) version.job = job;
  return version;
}

type InstalledModel = NonNullable<NonNullable<HostNativeState['installed']>['models']>[number];

function otherInstalledVersion(native: HostNativeState | null, installed: InstalledModel): ModelVersion {
  const label = installed.model_name || installed.model;
  const version: ModelVersion = {
    key: `${OTHER_INSTALLED}:${installed.model}`,
    generationId: OTHER_INSTALLED,
    generationLabel: 'Other installed',
    family: OTHER_INSTALLED,
    familyTitle: 'Other installed',
    model: label,
    id: installed.model,
    label,
    source: 'Other installed',
    about: '',
    downloadGb: installed.diskGb ?? 0,
    fit: fitFromGb(installed.diskGb ?? null),
    installed: true,
    ready: Boolean(installed.ready),
    needsNewerEngine: false,
  };
  const instanceId = instanceIdFor(native, installed.model);
  if (instanceId) version.instanceId = instanceId;
  const job = newestJob(native?.jobs, installed.model);
  if (job) version.job = job;
  return version;
}

function fallbackVersion(model: ModelInfo): ModelVersion {
  const label = model.family?.trim() || 'Other models';
  const generationId = generationIdFor(label);
  const version: ModelVersion = {
    key: `fallback:${model.id}`,
    generationId: generationId === 'other' ? OTHER_INSTALLED : generationId,
    generationLabel: label,
    family: model.family ?? '',
    familyTitle: label,
    model: model.quant || model.id,
    id: model.id,
    label: model.name || model.quant || model.id,
    source: label,
    about: model.note,
    downloadGb: model.sizeGb,
    fit: model.fit,
    installed: Boolean(model.installed ?? model.loaded),
    ready: Boolean(model.loaded),
    needsNewerEngine: false,
  };
  if (model.instanceId) version.instanceId = model.instanceId;
  return version;
}

export function buildGenerations(native: HostNativeState | null, decodeTps: number, fallbackModels?: ModelInfo[]): ModelGeneration[] {
  void decodeTps;
  const groups = new Map<string, ModelGeneration>();
  const add = (version: ModelVersion) => {
    let group = groups.get(version.generationId);
    if (!group) {
      group = { id: version.generationId, label: version.generationLabel, versions: [] };
      groups.set(version.generationId, group);
    }
    group.versions.push(version);
  };

  const catalogIds = new Set<string>();
  for (const family of native?.catalog?.families ?? []) {
    for (const size of family.sizes ?? []) {
      catalogIds.add(size.id);
      add(catalogVersion(native, family, size));
    }
  }

  for (const installed of native?.installed?.models ?? []) {
    if (catalogIds.has(installed.model)) continue;
    add(otherInstalledVersion(native, installed));
  }

  if (groups.size === 0 && fallbackModels?.length) {
    for (const model of fallbackModels) add(fallbackVersion(model));
  }

  return [...groups.values()].sort((a, b) => generationRank(a.id) - generationRank(b.id) || a.label.localeCompare(b.label));
}

export function loadPolicy(guard: MachineGuardState | null): LoadPolicy {
  if (!guard) {
    return {
      autoLoad: false,
      manualAllowed: false,
      warning: 'The machine guard is not reporting, so loading is paused.',
    };
  }
  const swap = typeof guard.swapUsedMb === 'number' && Number.isFinite(guard.swapUsedMb) ? guard.swapUsedMb : null;
  const manualAllowed = swap == null || swap < 1600;
  const warning = swap != null && swap >= 900
    ? swap >= 1600
      ? `Swap is ${swap} MB, at or above the 1600 MB safety line, so loading is paused.`
      : `Swap is ${swap} MB, above the 900 MB comfort line. Loading works, but the Mac may slow down.`
    : null;
  const autoLoad = swap != null && swap < 900 && guard.mode !== 'sport' && guard.reducedGb === 0;
  return { autoLoad, manualAllowed, warning };
}
