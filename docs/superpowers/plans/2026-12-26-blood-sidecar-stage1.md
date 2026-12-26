# Blood Sidecar Stage 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Port four pure load/refresh-time Node host modules to one Blood JSON sidecar and wire them behind unchanged Node exports as an opt-in path, with JavaScript default/fallback and parity/latency evidence.

**Architecture:** A standalone Blood package in `app/host/blood-sidecar/` implements typed pure functions behind one command-per-invocation JSON protocol. A Node bridge in `app/host/server/blood-sidecar.mjs` selects modules from `STRATA_BLOOD_MODULES`, runs the compiled binary with `spawnSync`, validates responses, and falls back to the existing JavaScript unless `STRATA_BLOOD_STRICT=1`. Existing module exports keep their signatures; default (env unset) behavior is unchanged.

**Tech Stack:** Blood 0.0.23 compiler/toolchain at `~/.blood`; Node 26 host and `node:test`; existing JavaScript modules remain the source of fallback behavior.

**Spec:** `docs/superpowers/specs/2026-12-26-blood-staged-migration-design.md`

## Global Constraints

- No engine, Tauri, Python, UI, installer, crypto, TLS, secrets or network changes.
- Default path (no `STRATA_BLOOD_MODULES`) must not spawn Blood and must stay byte-identical; opt-in path must match JavaScript outputs exactly (deep equality; `JSON.stringify` where key order matters).
- No model load, engine start or download; swap is high on this machine.
- Fork `Giathinh1234/Strats` only; never push `origin` (Niko1221/Strata). Exclude pre-existing dirty artifacts from commits.
- Blood repo has no `.cpp`/`blood.cpp`; do not borrow/integrate any C++ from it. Only `.blood` code in the isolated sidecar.

## Review Focus

- Non-finite/string/undefined inputs to numeric policy functions must produce the same result as JavaScript, not crash or change on JSON encoding (`NaN`/`Infinity` are not valid JSON numbers).
- Arbitrary extra keys in saved config and catalog objects must survive Node wrappers (`applyMacMemory`, `markEngine`, engine-version evaluation) with object identity/immutability preserved (launch copies do not mutate saved config).
- Exact note/refusal strings, rounding and defaults must match JavaScript, including model names with non-ASCII text and missing catalog fields.
- Default runs with `STRATA_BLOOD_MODULES` unset must never read `STRATA_BLOOD_BIN`, spawn a process, or warn.
- Missing/broken sidecar must fall back to JavaScript when non-strict and fail loudly in strict mode; invalid protocol/unknown commands exit 2 with a JSON error and no stray stdout.

---

### Task 1: Sidecar package, protocol, Node bridge and `slot-cache` module

**Files:**
- Create: `app/host/blood-sidecar/package.blood`
- Create: `app/host/blood-sidecar/main.blood`
- Create: `app/host/blood-sidecar/slot_cache.blood`
- Create: `app/host/blood-sidecar/slot_cache_tests.blood`
- Create: `app/host/blood-sidecar/.gitignore`, `.gitattributes`, `AGENTS.md` (generated layout, keep generated ignore rules)
- Create: `app/host/server/blood-sidecar.mjs`
- Modify: `app/host/server/slot-cache-policy.mjs` (delegate when enabled; JavaScript stays default)
- Create: `app/host/tests/blood-sidecar.test.mjs`
- Create: `app/host/blood-sidecar/README.md`

**Interfaces:**
- Binary `strats-blood-sidecar`: `argv[1]` is one command (`slot-cache.mib`); stdin is one JSON input object; stdout is one JSON response `{"ok":true,"result":...}` or `{"ok":false,"error":"..."}`; exit 0 on success and 2 on usage/decode/unknown-command/invalid-input errors; no stderr noise for expected errors.
- `app/host/server/blood-sidecar.mjs` exports:
  - `bloodEnabled(moduleName, env = process.env) -> bool` (`STRATA_BLOOD_MODULES` comma-separated ids, or `all`; unset/empty is disabled).
  - `withBlood(moduleName, command, input, fallback, { env = process.env } = {}) -> any`: disabled -> `fallback()`; enabled -> resolve `STRATA_BLOOD_BIN` (non-empty path required), `spawnSync(binary, [command], { input: JSON.stringify(input), encoding: 'utf8', timeout: 2000, maxBuffer: 4 * 1024 * 1024 })`, validate status/JSON/`ok`; success returns `result`; failure throws if `STRATA_BLOOD_STRICT === '1'`, else warns once per command and calls `fallback()`.
  - `resetBloodSidecarForTests()` clears the warned-commands set.
- `slot_cache.blood` exports `pub fn slot_cache_mib(multi_slot: bool, ram_valid: bool, ram_gb: f64, has_configured: bool, configured_valid: bool, configured: f64) -> u64` matching `slotCacheMib` branch rules (configured present wins; multi-slot zero; valid RAM thresholds 24/48).
- Node wrapper `slotCacheMib(input = {})` preserves the existing signature/default destructuring and projects JS coercion (`Number(...)`, `configured !== undefined && configured !== null`) into the typed Blood input; non-finite numbers use validity flags rather than invalid JSON.

- [ ] **Step 1: Write failing Blood tests** in `slot_cache_tests.blood` covering: thresholds under 24/24–48/48+, `multi_slot` zero, configured 0/1024/512/junk/negative, unknown RAM/invalid RAM, and default one-slot behavior. Run `export PATH="$HOME/.blood/bin:$PATH"; cd app/host/blood-sidecar && blood test` and confirm failure for missing function/package.
- [ ] **Step 2: Scaffold the Blood package and implement `slot_cache_mib` plus `main.blood` protocol** with typed `@derive(std.Json)` input/response structs for `slot-cache.mib`; decode input JSON, dispatch command, encode response; catch malformed JSON/unknown command into `{"ok":false,"error":"..."}` with exit 2. Run `blood test`, `blood check`, `blood lint`, and `blood build -o <temp>/strats-blood-sidecar`; all pass.
- [ ] **Step 3: Implement the Node bridge** with the exports above. Verify manually with the built binary: valid command returns JSON result, missing/unknown command or bad JSON returns error object and exit 2, missing binary in non-strict fallback logs once and returns JS value, strict throws.
- [ ] **Step 4: Delegate `slotCacheMib`** in `slot-cache-policy.mjs` via `withBlood('slot-cache', 'slot-cache.mib', projectedInput, () => slotCacheMibJs(input))`, keeping the original function body as private fallback and preserving default behavior when disabled.
- [ ] **Step 5: Write `app/host/tests/blood-sidecar.test.mjs`** with helper to locate/build Blood (`STRATA_BLOOD_BIN`, `~/.blood/bin/blood`, or `blood` on PATH) into a temp directory; skip opt-in tests with a clear message when unavailable. Tests: default env does not spawn/require binary; opt-in matches JavaScript across all existing `slot-cache-policy.test.mjs` cases plus non-finite/string edge cases; fallback and strict behavior; protocol error exit 2.
- [ ] **Step 6: Run targeted tests** (`cd app/host && node --test tests/slot-cache-policy.test.mjs tests/blood-sidecar.test.mjs`) and confirm all pass. Commit source files only.

### Task 2: `engine-version` module

**Files:**
- Create: `app/host/blood-sidecar/engine_version.blood`, `engine_version_tests.blood`
- Modify: `app/host/blood-sidecar/main.blood` (dispatch `engine-version.parse`, `.too-old`, `.evaluate`, `.refusal`)
- Modify: `app/host/server/engine-version.mjs` (delegate version/catalog evaluation when enabled; keep `lacksProgram` and JS fallback)
- Modify: `app/host/tests/blood-sidecar.test.mjs` (add engine-version parity/fallback tests)

**Interfaces:**
- Blood commands:
  - `engine-version.parse` input `{value:str}` -> result `Option<Vec<u64>>` (JSON array or null), matching `/^\s*v?(\d+(?:\.\d+){0,3})/` for ASCII engine-version strings.
  - `engine-version.too-old` input `{installed:str, minimum:str, minimum_truthy:bool, source_local:bool}` -> bool.
  - `engine-version.evaluate` input `{engine_version:str, source_local:bool, sizes:[{id:str, model:str, engine_min:str, minimum_truthy:bool, lacks_program:bool}]}` -> list `{needs_newer_engine:bool, refusal:Option<str>}` aligned by index; refusal uses exact existing model/minimum/version text.
  - `engine-version.refusal` input same plus `model_id:str` -> `Option<str>` for first matching id, null if absent/not needed.
- Node wrappers keep `parseEngineVersion`, `engineTooOld`, `markEngine`, `engineRefusal` signatures; `markEngine` rebuilds `{...catalog, families: catalog.families.map(...)}` preserving unknown fields and spreading each size object; `engineRefusal` preserves current missing-catalog/model behavior. `lacksProgram` stays JavaScript and feeds `lacks_program`.

- [ ] **Step 1: Add failing Blood tests** for parse (`0.1.74`, `v1.2.3`, `1.2.3.4.5`, invalid/empty), comparison (0.1.45 < 0.1.45.1, local false, unreadable false), lacks-program refusal vs version refusal exact strings, and non-ASCII/unknown fields in model names.
- [ ] **Step 2: Implement typed Blood structs/functions and commands**, run `blood test`, `blood check`, `blood lint`, rebuild binary.
- [ ] **Step 3: Delegate Node exports** via `withBlood('engine-version', ...)` with projected input and original JS logic as fallback; keep default path identical.
- [ ] **Step 4: Extend Node tests**: compare default vs opt-in strict results for all cases in `engine-program.test.mjs`, plus missing/null fields, unknown extra catalog/family/size keys preserved, and non-ASCII names. Run `cd app/host && node --test tests/engine-program.test.mjs tests/blood-sidecar.test.mjs`; all pass. Commit source files only.

### Task 3: `native-parallel` decision functions

**Files:**
- Create: `app/host/blood-sidecar/parallel.blood`, `parallel_tests.blood`
- Modify: `app/host/blood-sidecar/main.blood` (dispatch `parallel.slot-gb`, `.engine-facts`, `.choose`)
- Modify: `app/host/server/native-parallel.mjs` (delegate `slotGb`, `engineFacts`, `chooseParallel` when enabled; keep `applyParallel`/`withoutParallel` and JavaScript fallback)
- Modify: `app/host/tests/blood-sidecar.test.mjs`

**Interfaces:**
- Blood commands:
  - `parallel.slot-gb` input `{context:f64, family:str, kv:str}` -> f64 using exact current formulas/constants (12 attention layers, 45_000 q36, +0.17/+0.07, q4_0 1150 vs 2100).
  - `parallel.engine-facts` input projected fields `{args:[str], context:Option<f64>, kv_arg:str, model_name:str, gpus:[i64], config_mtp_false:bool}` -> `{args:[str], context:Option<f64>, kv:str, family:str, gpus:[i64], mtp:bool, batchMtp:bool, explicitBatch:bool}` matching current `engineFacts` (including qwen3.6/qwen36/35b-a3b family regex case-insensitivity and q4 kv match).
  - `parallel.choose` input projected fields for facts + config/values (`parallel` chosen presence/number, `batchMtp`/`drafting` wish values, resolved `drafter_is_dflash2`, selected hardware cards as valid positive numbers, `requested`) -> `{slots:u64, batchMtp:bool, explicit:bool, requested:u64, note:Option<str>, slot_gb:f64}` with exact notes, policy constants and ordering. Node wrapper calls original projection logic for non-finite/coercion edge cases (fallback to JS) so JSON never carries NaN/Infinity.
- Node exports keep signatures; `applyParallel` and `withoutParallel` remain JavaScript because they splice arbitrary config objects.

- [ ] **Step 1: Add failing Blood tests** for `slot_gb` default/q36/q4, `engine_facts` default/flags/model names/gpu normalization, and `choose_parallel` explicit choice, DFlash2 note, no hardware, fit policy boundaries, note strings, batch-mtp wish/auto behavior, multi-GPU and hardware filtering.
- [ ] **Step 2: Implement Blood functions/structs/commands**, run `blood test`, `blood check`, `blood lint`, rebuild binary.
- [ ] **Step 3: Delegate Node exports** via bridge with projection helpers and JS fallback; keep constants/notes exports unchanged.
- [ ] **Step 4: Extend Node tests** comparing default vs opt-in strict for all `parallel-default.test.mjs` cases plus edge inputs and exact note strings; verify `applyParallel`/`withoutParallel` unchanged. Run `cd app/host && node --test tests/parallel-default.test.mjs tests/blood-sidecar.test.mjs tests/drafting.test.mjs tests/ling32-family.test.mjs tests/qwen4-family.test.mjs`; all pass. Commit source files only.

### Task 4: `mac-memory` module

**Files:**
- Create: `app/host/blood-sidecar/mac_memory.blood`, `mac_memory_tests.blood`
- Modify: `app/host/blood-sidecar/main.blood` (dispatch `mac-memory.supports`, `.format-env`, `.apply-plan`)
- Modify: `app/host/server/mac-memory.mjs` (delegate `supportsMacMemory`, `formatPlanEnv`, decision patch for `applyMacMemory`; preserve original JS fallback and immutable launch copies)
- Modify: `app/host/tests/blood-sidecar.test.mjs`

**Interfaces:**
- Blood commands:
  - `mac-memory.supports` input `{platform:str, arch:str, ram_valid:bool, ram_gb:f64}` -> bool (darwin, arm64, ramGb >= 16).
  - `mac-memory.format-env` input `{keep_free_gb:f64, arena_valid:bool, arena_gb:f64}` -> `{keep_free_gb:str, arena:Option<str>}` using one-decimal formatting (`5.0`, `8.0`); wrapper builds env keys in exact insertion order.
  - `mac-memory.apply-plan` input `{args:[str], has_args:bool, plan:{mode:str, target_resident_gb:f64, keep_free_gb:f64, arena_gb:Option<f64>, system_floor_gb:f64, context_tokens:Option<u64>, vision_false:bool}, at:str}` -> `{keep_free_gb:str, arena:Option<str>, args_append:[str], ui:{mode, target_resident_gb, control_reserve_mb:300, keep_free_gb, arena_gb:Option<f64>, system_floor_gb, verify_resident:true, at}}` so Node spreads original cfg/env, deletes arena when absent, appends args, and sets `ui_mac_memory`; default `at` computed in Node when omitted.
- Node `applyMacMemory` keeps exact behavior: returns a new object, never mutates cfg, preserves unknown cfg/env/args and existing arena deletion rule, adds `--max-context` only if none of `--max-context`/`--ctx-size`/`-c`, adds `--vision off` only if plan vision false and `--vision` absent.

- [ ] **Step 1: Add failing Blood tests** for supports boundaries, env formatting including null/undefined arena, args append guards, vision false, ui fields, timestamp string and exact `5.0`/`8.0` formatting.
- [ ] **Step 2: Implement Blood functions/structs/commands**, run `blood test`, `blood check`, `blood lint`, rebuild binary.
- [ ] **Step 3: Delegate Node exports** behind bridge with original JS fallback; ensure saved cfg/env/args are not mutated and unknown keys survive.
- [ ] **Step 4: Extend Node tests** comparing default vs opt-in strict on all `mac-memory-mode.test.mjs` cases plus unknown keys, existing `STRATA_METAL_ARENA_GB`, existing args and default `at`; assert deep immutability of input cfg. Run `cd app/host && node --test tests/mac-memory-mode.test.mjs tests/blood-sidecar.test.mjs`; all pass. Commit source files only.

### Task 5: Parity/latency evidence, docs, review and full verification

**Files:**
- Create: `app/host/blood-sidecar/compare.mjs`
- Update: `app/host/blood-sidecar/README.md`
- Update: `app/host/tests/blood-sidecar.test.mjs` (if coverage gaps found during review)
- Run: full host suite, typecheck/build as applicable, full diff check

- [ ] **Step 1: Implement `compare.mjs <binary>`** to run `STRATA_BLOOD_MODULES=all`, `STRATA_BLOOD_BIN=<binary>`, `STRATA_BLOOD_STRICT=1` vs default JS across fixtures for all four modules, compare with `assert.deepStrictEqual` and `JSON.stringify` where key order matters, print each mismatch and exit 1, otherwise print pass count; optional `--latency` measures median and p95 ms per call for JS vs sidecar over repeated calls (e.g. 25 runs) and prints them.
- [ ] **Step 2: Run Blood and Node verification**:
  - `export PATH="$HOME/.blood/bin:$PATH"; cd app/host/blood-sidecar && blood test && blood check && blood lint && blood build -o <temp>/strats-blood-sidecar`
  - `node app/host/blood-sidecar/compare.mjs <temp>/strats-blood-sidecar --latency`
  - `cd app/host && node --test tests/blood-sidecar.test.mjs tests/slot-cache-policy.test.mjs tests/engine-program.test.mjs tests/parallel-default.test.mjs tests/mac-memory-mode.test.mjs`
  - Full `cd app/host && npm test`
- [ ] **Step 3: Update README** with Blood version, build/run commands, environment variables, module list, exact commands/results, fixture count, measured latency and binary size, default/fallback semantics, caveats (pre-alpha, not packaged, no engine/C++ changes, no blood.cpp exists) and rollback.
- [ ] **Step 4: Review the diff** against the spec/review focus; fix any Critical/Important findings, record deferred minors in `.superpowers/sdd/2026-12-26-blood-sidecar-stage1/progress.md`; commit source-only (exclude pre-existing dirty artifacts) with area title `[Other] add opt-in Blood sidecar for four pure host modules` and push only to fork `feat/mac-tune-arena` after verification.
