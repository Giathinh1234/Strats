/**
 * The app side of the macOS resident-memory mode.
 *
 * The numbers come from `strata_control/mac_memory.py`; this module only
 * decides whether the mode is supported and applies a plan to a launch copy.
 * Saved run configs and arguments are never mutated.
 */
import { bloodEnabled, withBlood } from './blood-sidecar.mjs';

const JS_FALLBACK = Symbol('js-fallback');

function supportsMacMemoryJs({ platform, arch, ramGb } = {}) {
  return platform === 'darwin' && arch === 'arm64' && Number(ramGb) >= 16;
}

const gb = value => `${Number(value).toFixed(1)}`;

function formatPlanEnvJs(plan) {
  const env = { STRATA_METAL_KEEP_FREE_GB: gb(plan.keep_free_gb) };
  if (plan.arena_gb !== null && plan.arena_gb !== undefined) env.STRATA_METAL_ARENA_GB = gb(plan.arena_gb);
  return env;
}

function applyMacMemoryJs(cfg, plan, { at = new Date().toISOString() } = {}) {
  const out = { ...cfg, env: { ...(cfg.env ?? {}), ...formatPlanEnvJs(plan) } };
  if (plan.arena_gb === null || plan.arena_gb === undefined) delete out.env.STRATA_METAL_ARENA_GB;
  // A bigger arena only helps if what sits beside it stops eating the cap.
  // The same rule lives in `strata_control/mac_memory.py` (apply()).
  const args = [...(cfg.args ?? [])];
  const has = name => args.includes(name);
  if (plan.context_tokens && !has('--max-context') && !has('--ctx-size') && !has('-c')) {
    args.push('--max-context', String(plan.context_tokens));
  }
  if (plan.vision === false && !has('--vision')) args.push('--vision', 'off');
  out.args = args;
  out.ui_mac_memory = {
    mode: plan.mode,
    target_resident_gb: plan.target_resident_gb,
    control_reserve_mb: 300,
    keep_free_gb: plan.keep_free_gb,
    arena_gb: plan.arena_gb ?? null,
    system_floor_gb: plan.system_floor_gb,
    verify_resident: true,
    at,
  };
  return out;
}

export function supportsMacMemory(input = {}) {
  if (!bloodEnabled('mac-memory')) return supportsMacMemoryJs(input);
  const { platform, arch, ramGb } = input;
  const ram = Number(ramGb);
  if (!Number.isFinite(ram)) return supportsMacMemoryJs(input);
  const projected = {
    platform: platform === 'darwin' ? 'darwin' : 'other',
    arch: arch === 'arm64' ? 'arm64' : 'other',
    ram_valid: true,
    ram_gb: ram,
  };
  return withBlood('mac-memory', 'mac-memory.supports', projected, () => supportsMacMemoryJs(input));
}

function projectFormatEnv(plan) {
  if (plan === null || plan === undefined) return null;
  const keep = Number(plan.keep_free_gb);
  if (!Number.isFinite(keep) || Math.abs(keep) >= 1e15) return null;
  const hasArena = plan.arena_gb !== null && plan.arena_gb !== undefined;
  let arena = 0;
  if (hasArena) {
    arena = Number(plan.arena_gb);
    if (!Number.isFinite(arena) || Math.abs(arena) >= 1e15) return null;
  }
  return { keep_free_gb: keep, arena_valid: hasArena, arena_gb: arena };
}

export function formatPlanEnv(plan) {
  if (!bloodEnabled('mac-memory')) return formatPlanEnvJs(plan);
  const projected = projectFormatEnv(plan);
  if (projected === null) return formatPlanEnvJs(plan);
  const result = withBlood('mac-memory', 'mac-memory.format-env', projected, () => ({ [JS_FALLBACK]: formatPlanEnvJs(plan) }));
  if (result && result[JS_FALLBACK] !== undefined) return result[JS_FALLBACK];
  const env = { STRATA_METAL_KEEP_FREE_GB: result.keep_free_gb };
  if (result.arena !== null && result.arena !== undefined) env.STRATA_METAL_ARENA_GB = result.arena;
  return env;
}

function projectApplyPlan(cfg, plan, at) {
  if (cfg === null || cfg === undefined || plan === null || plan === undefined) return null;
  if (typeof at !== 'string' || typeof plan.mode !== 'string') return null;
  const finiteNumber = value => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) < 1e15 && !Object.is(value, -0);
  if (!finiteNumber(plan.target_resident_gb) || !finiteNumber(plan.keep_free_gb) || !finiteNumber(plan.system_floor_gb)) return null;
  const arenaPresent = plan.arena_gb !== null && plan.arena_gb !== undefined;
  let arena = 0;
  if (arenaPresent) {
    if (!finiteNumber(plan.arena_gb)) return null;
    arena = plan.arena_gb;
  }
  let contextTokens = null;
  if (plan.context_tokens) {
    if (typeof plan.context_tokens !== 'number' || !Number.isSafeInteger(plan.context_tokens) || plan.context_tokens <= 0) return null;
    contextTokens = plan.context_tokens;
  }
  let args = [];
  let hasArgs = false;
  if (cfg.args !== null && cfg.args !== undefined) {
    if (!Array.isArray(cfg.args)) return null;
    for (let i = 0; i < cfg.args.length; i++) {
      if (!(i in cfg.args) || typeof cfg.args[i] !== 'string') return null;
      args.push(cfg.args[i]);
    }
    hasArgs = true;
  }
  return {
    args,
    has_args: hasArgs,
    plan: {
      mode: plan.mode,
      target_resident_gb: plan.target_resident_gb,
      keep_free_gb: plan.keep_free_gb,
      arena_gb: arenaPresent ? arena : null,
      system_floor_gb: plan.system_floor_gb,
      context_tokens: contextTokens,
      vision_false: plan.vision === false,
    },
    at,
  };
}

export function applyMacMemory(cfg, plan, { at = new Date().toISOString() } = {}) {
  if (!bloodEnabled('mac-memory')) return applyMacMemoryJs(cfg, plan, { at });
  const projected = projectApplyPlan(cfg, plan, at);
  if (projected === null) return applyMacMemoryJs(cfg, plan, { at });
  const result = withBlood('mac-memory', 'mac-memory.apply-plan', projected, () => ({ [JS_FALLBACK]: applyMacMemoryJs(cfg, plan, { at }) }));
  if (result && result[JS_FALLBACK] !== undefined) return result[JS_FALLBACK];
  const out = { ...cfg, env: { ...(cfg.env ?? {}), STRATA_METAL_KEEP_FREE_GB: result.keep_free_gb } };
  if (result.arena === null || result.arena === undefined) delete out.env.STRATA_METAL_ARENA_GB;
  else out.env.STRATA_METAL_ARENA_GB = result.arena;
  out.args = [...(cfg.args ?? []), ...result.args_append];
  const ui = result.ui;
  out.ui_mac_memory = {
    mode: ui.mode,
    target_resident_gb: ui.target_resident_gb,
    control_reserve_mb: ui.control_reserve_mb,
    keep_free_gb: ui.keep_free_gb,
    arena_gb: ui.arena_gb,
    system_floor_gb: ui.system_floor_gb,
    verify_resident: ui.verify_resident,
    at: ui.at,
  };
  return out;
}
