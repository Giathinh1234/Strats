# Blood sidecar (Stage 1)

Opt-in [Blood](https://github.com/anomalyco/blood) 0.0.23 sidecar for four pure
Node host modules. The sidecar is a small JSON-over-stdin/stdout executable that
is built separately. It is not shipped in the app installer and nothing turns it
on by default.

## Modules

- `slot-cache` — `slotCacheMib` budget arithmetic.
- `engine-version` — version parsing/comparison, catalog marking and refusal text.
- `parallel` — `slotGb`, `engineFacts`, `chooseParallel` decisions.
- `mac-memory` — macOS resident-memory mode support, environment formatting and
  launch-copy planning.

Each Node module keeps its original JavaScript implementation. With the sidecar
off, the wrapper calls the JavaScript implementation directly and does not spawn
a process.

## Enable from Node

Environment variables (all optional):

| Variable | Meaning |
| --- | --- |
| `STRATA_BLOOD_MODULES` | Comma-separated module names (`slot-cache`, `engine-version`, `parallel`, `mac-memory`) or `all`. Empty or unset disables Blood. |
| `STRATA_BLOOD_BIN` | Path to the compiled sidecar binary. Relative/absolute; must exist for Blood to be used. |
| `STRATA_BLOOD_STRICT` | Set to `1` to throw when an enabled sidecar call fails. Otherwise the first failure prints one warning and falls back to JavaScript for that call. |

Example:

```sh
STRATA_BLOOD_MODULES=all \
STRATA_BLOOD_BIN="$TMPDIR/strats-blood-sidecar" \
node server/index.mjs
```

The default JavaScript path stays byte-identical in behavior. If the sidecar
binary is missing, exits non-zero, returns invalid JSON, times out (2 s) or
exceeds 4 MB of output, enabled calls use the JavaScript fallback unless
`STRATA_BLOOD_STRICT=1` is set.

## Build and test (Blood 0.0.23)

Official Blood install used for these results:

```sh
curl -fsSL https://github.com/anomalyco/blood/raw/HEAD/tools/install/install.sh -o install.sh
sh install.sh
export PATH="$HOME/.blood/bin:$PATH"
blood --version   # blood 0.0.23
```

From the repository root:

```sh
export PATH="$HOME/.blood/bin:$PATH"
cd app/host/blood-sidecar
blood test
blood check
blood lint
blood build -o /private/var/folders/d8/cghgw6kd36x8pcjp8snzkyd80000gn/T/opencode/strats-blood-sidecar
cd /Users/giathinh/strata
node app/host/blood-sidecar/compare.mjs /private/var/folders/d8/cghgw6kd36x8pcjp8snzkyd80000gn/T/opencode/strats-blood-sidecar --latency
```

`compare.mjs <binary> [--latency]` runs the four modules with default JavaScript
versus `STRATA_BLOOD_MODULES=all`, `STRATA_BLOOD_BIN=<binary>`,
`STRATA_BLOOD_STRICT=1`, comparing values, error results and JSON key order. It
exits 1 on the first mismatch and prints a pass count otherwise. `--latency`
adds median/p95 timings over 25 measured calls per representative fixture.

## Results measured on this machine (macOS arm64, 2026-12-26)

- Blood 0.0.23: `blood test` 18 passed / 0 failed / 0 refused; `blood check` ok;
  `blood lint` 0 findings; `blood build` ok. The built binary was 434,225 bytes
  in this run (rebuild size may vary).
- `compare.mjs`: `PASS: 320 fixtures matched` across
  `slot-cache=15`, `engine-version=76`, `parallel=45`, `mac-memory=184`.
- Representative latency, median / p95 milliseconds, 25 runs each, including
  process spawn for Blood (JavaScript numbers are in-process calls):

  | Case | JS median | JS p95 | Blood median | Blood p95 |
  | --- | ---: | ---: | ---: | ---: |
  | slotCacheMib 48 GB | 0.0014 | 0.0023 | 1.1271 | 1.2160 |
  | parseEngineVersion | 0.0016 | 0.0019 | 1.1635 | 1.2415 |
  | slotGb 32k q36 | 0.0011 | 0.0020 | 1.0723 | 1.1057 |
  | chooseParallel 24 GB | 0.0022 | 0.0032 | 1.0991 | 1.2210 |
  | supportsMacMemory | 0.0015 | 0.0021 | 1.0832 | 1.1533 |
  | formatPlanEnv | 0.0013 | 0.0024 | 1.0593 | 1.1235 |
  | applyMacMemory | 0.0015 | 0.0024 | 1.0599 | 1.1643 |

- Targeted Node tests (`tests/blood-sidecar.test.mjs`,
  `tests/slot-cache-policy.test.mjs`, `tests/engine-program.test.mjs`,
  `tests/parallel-default.test.mjs`, `tests/mac-memory-mode.test.mjs`): 47
  passed / 0 failed.
- Full host suite (`cd app/host && npm test`): 2809 tests, 2651 passed, 0 failed,
  158 skipped. Skips are environment-dependent tests, including the real
  Harness tests (`STRATA_HARNESS_DIR` not set).

These are load/refresh-time helpers called at most a few times per host start or
model refresh, not hot-path request handling; the sidecar deliberately pays a
process spawn per call. No model or engine was started for this verification.

## Caveats

- Blood is early pre-alpha (0.0.23): no backward-compatibility promise, no
  production packaging, and no crypto/TLS/network/secrets handling in this
  stage.
- Upstream `anomalyco/blood` has no `.cpp` source files (its sources are
  `.blood`); this stage changes no engine or C++ code and integrates no
  `blood.cpp`.
- The sidecar binary is not included in the installer or app bundle. The
  default app path remains pure JavaScript.
- Node wrappers normalize inputs into the sidecar's JSON schema and fall back to
  JavaScript for non-JSON edge inputs (non-finite values, huge numbers, unusual
  coercions) so default behavior is preserved.

## Rollback

Unset `STRATA_BLOOD_MODULES` (or set it empty) to return immediately to pure
JavaScript without rebuilding. To remove the experiment completely, delete
`app/host/blood-sidecar/` and revert the wrapper commits on the branch; no
installer, engine or UI changes depend on it.
