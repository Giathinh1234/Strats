// Opt-in bridge to the Blood sidecar. With STRATA_BLOOD_MODULES unset the
// existing JavaScript runs; enabled modules call the local binary and fall
// back to JavaScript (or throw in strict mode) on any failure.
import { spawnSync } from 'node:child_process';

const warned = new Set();

/** True when STRATA_BLOOD_MODULES selects this module (`all` selects every module). */
export function bloodEnabled(moduleName, env = process.env) {
  const raw = env?.STRATA_BLOOD_MODULES;
  if (typeof raw !== 'string' || !raw.trim()) return false;
  const tokens = raw.split(',').map(token => token.trim()).filter(Boolean);
  return tokens.includes('all') || tokens.includes(moduleName);
}

export function resetBloodSidecarForTests() {
  warned.clear();
}

function warnOnce(command, reason) {
  if (warned.has(command)) return;
  warned.add(command);
  try {
    console.warn(`[blood-sidecar] ${command}: ${reason}; using JavaScript fallback`);
  } catch {}
}

/**
 * Run `command` in the Blood sidecar when enabled. Returns its JSON `result`;
 * otherwise runs `fallback` (the original JavaScript). A failing sidecar warns
 * once and falls back unless STRATA_BLOOD_STRICT=1, which throws instead.
 */
export function withBlood(moduleName, command, input, fallback, { env = process.env } = {}) {
  if (!bloodEnabled(moduleName, env)) return fallback();
  const strict = env?.STRATA_BLOOD_STRICT === '1';
  const failed = reason => {
    if (strict) throw new Error(`Blood sidecar ${command} failed: ${reason}`);
    warnOnce(command, reason);
    return fallback();
  };

  const binary = env?.STRATA_BLOOD_BIN;
  if (typeof binary !== 'string' || !binary.trim()) return failed('STRATA_BLOOD_BIN is not set');

  let serialized;
  try {
    serialized = JSON.stringify(input);
  } catch (error) {
    return failed(`input is not JSON: ${error.message}`);
  }
  if (typeof serialized !== 'string') return failed('input is not JSON');

  let run;
  try {
    run = spawnSync(binary, [command], { input: serialized, encoding: 'utf8', timeout: 2000, maxBuffer: 4 * 1024 * 1024 });
  } catch (error) {
    return failed(error.message);
  }
  if (run.error) return failed(run.error.message);
  if (run.signal) return failed(`terminated by ${run.signal}`);

  let parsed;
  try {
    parsed = JSON.parse(run.stdout);
  } catch {
    return failed(`invalid JSON output (status ${run.status})`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return failed('response is not an object');
  if (parsed.ok === false) return failed(typeof parsed.error === 'string' ? parsed.error : 'reported an error');
  if (run.status !== 0) return failed(`exited ${run.status}`);
  if (parsed.ok !== true || !Object.prototype.hasOwnProperty.call(parsed, 'result')) return failed('response is missing result');
  return parsed.result;
}
