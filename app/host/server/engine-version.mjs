import { bloodEnabled, withBlood } from './blood-sidecar.mjs';

const FALLBACK = Symbol('blood-fallback');
const OVERSIZE_VERSION_NUMBER = /\d{20,}/;
const hasOversizeVersionNumber = value => OVERSIZE_VERSION_NUMBER.test(value);

/**
 * Does the installed engine read a model's files? The catalog (tools/strata_mcp.py, from setup.py's MODELS) names the first engine
 * that does (`engine_min`, e.g. Gyro: 0.1.45.1, because its expert files are native_experts v5 and the released 0.1.45 stops at v4).
 * An older engine would start the download and then fail on the files, so the app says "needs a newer engine" first.
 */
function parseEngineVersionJs(value) {
  const m = /^\s*v?(\d+(?:\.\d+){0,3})/.exec(String(value ?? ''));
  return m ? m[1].split('.').map(Number) : null;
}

/** True when `installed` is known and older than `minimum`. An engine built from this checkout ('local') or one whose version cannot be read is never called too old. */
function engineTooOldJs(installed, minimum, source = null) {
  if (!minimum || source === 'local') return false;
  const have = parseEngineVersionJs(installed), need = parseEngineVersionJs(minimum);
  if (!have || !need) return false;
  for (let i = 0; i < 4; i++) {
    const a = have[i] ?? 0, b = need[i] ?? 0;
    if (a !== b) return a < b;
  }
  return false;
}

/** A size that names the program it runs on (Qwen4's .strata builds: `strata-q4-lite` inside the q4_lite engine folder, `engine_has_program` from the catalog) needs a newer engine
 *  when the installed folder lacks it. Only an explicit false counts: a catalog without the field, or null (no engine installed yet), never marks a size. */
export function lacksProgram(size) {
  return size?.engine_has_program === false;
}

/** The catalog with `needsNewerEngine` on every size the installed engine cannot read. */
function markEngineJs(catalog, engine) {
  if (!catalog || !Array.isArray(catalog.families)) return catalog;
  const version = engine?.version ?? null, source = engine?.source ?? null;
  return { ...catalog, families: catalog.families.map(f => ({ ...f, sizes: (f.sizes ?? []).map(s => ({ ...s, needsNewerEngine: lacksProgram(s) || engineTooOldJs(version, s.engine_min, source) })) })) };
}

/** The plain sentence for a refused install or load, or null when the engine is new enough. */
function engineRefusalJs(catalog, modelId, engine) {
  const size = catalog?.families?.flatMap(f => f.sizes ?? []).find(s => s.id === modelId);
  if (!size?.needsNewerEngine) return null;
  if (lacksProgram(size)) return `This model needs a newer engine: ${size.model} runs on a program the installed engine does not have yet. Update the engine in Settings, then try again.`;
  return `This model needs a newer engine: ${size.model} needs engine ${size.engine_min} or newer, and this one is ${engine?.version}. Update the engine in Settings, then try again.`;
}

export function parseEngineVersion(value) {
  if (!bloodEnabled('engine-version')) return parseEngineVersionJs(value);
  const raw = String(value ?? '');
  if (hasOversizeVersionNumber(raw)) return parseEngineVersionJs(raw);
  return withBlood('engine-version', 'engine-version.parse', { value: raw }, () => parseEngineVersionJs(value));
}

export function engineTooOld(installed, minimum, source = null) {
  if (!bloodEnabled('engine-version')) return engineTooOldJs(installed, minimum, source);
  const input = {
    installed: String(installed ?? ''),
    minimum: String(minimum ?? ''),
    minimum_truthy: Boolean(minimum),
    source_local: source === 'local',
  };
  if (hasOversizeVersionNumber(input.installed) || hasOversizeVersionNumber(input.minimum)) return engineTooOldJs(installed, minimum, source);
  return withBlood('engine-version', 'engine-version.too-old', input, () => engineTooOldJs(installed, minimum, source));
}

function engineSizesInput(catalog) {
  const sizes = [];
  for (const family of catalog?.families ?? []) {
    for (const size of family?.sizes ?? []) {
      sizes.push({
        id: size?.id === undefined || size?.id === null ? '' : String(size.id),
        model: String(size?.model),
        engine_min: String(size?.engine_min),
        minimum_truthy: Boolean(size?.engine_min),
        lacks_program: lacksProgram(size),
      });
    }
  }
  return sizes;
}

function engineInput(catalog, engine) {
  const version = engine?.version ?? null;
  const source = engine?.source ?? null;
  return {
    engine_version: version === null ? '' : String(version),
    source_local: source === 'local',
    sizes: engineSizesInput(catalog),
  };
}

export function markEngine(catalog, engine) {
  if (!bloodEnabled('engine-version')) return markEngineJs(catalog, engine);
  if (!catalog || !Array.isArray(catalog.families)) return markEngineJs(catalog, engine);
  const input = engineInput(catalog, engine);
  if (hasOversizeVersionNumber(input.engine_version) || input.sizes.some(size => hasOversizeVersionNumber(size.engine_min))) return markEngineJs(catalog, engine);
  const evaluated = withBlood('engine-version', 'engine-version.evaluate', input, () => FALLBACK);
  if (evaluated === FALLBACK) return markEngineJs(catalog, engine);
  let index = 0;
  return {
    ...catalog,
    families: catalog.families.map(family => ({
      ...family,
      sizes: (family.sizes ?? []).map(size => ({
        ...size,
        needsNewerEngine: evaluated[index++].needs_newer_engine,
      })),
    })),
  };
}

export function engineRefusal(catalog, modelId, engine) {
  if (!bloodEnabled('engine-version')) return engineRefusalJs(catalog, modelId, engine);
  if (typeof modelId !== 'string' || !catalog || !Array.isArray(catalog.families)) return engineRefusalJs(catalog, modelId, engine);
  // The sidecar's JSON schema carries string ids; non-string ids must not be coerced into matches.
  if (catalog.families.some(family => Array.isArray(family?.sizes) && family.sizes.some(size => typeof size?.id !== 'string'))) return engineRefusalJs(catalog, modelId, engine);
  const input = { ...engineInput(catalog, engine), model_id: modelId };
  if (hasOversizeVersionNumber(input.engine_version) || input.sizes.some(size => hasOversizeVersionNumber(size.engine_min))) return engineRefusalJs(catalog, modelId, engine);
  const refusal = withBlood('engine-version', 'engine-version.refusal', input, () => FALLBACK);
  return refusal === FALLBACK ? engineRefusalJs(catalog, modelId, engine) : refusal;
}
