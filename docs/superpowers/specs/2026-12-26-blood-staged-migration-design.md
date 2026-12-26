# Blood Staged Migration — Stage 1 Design

Date: 2026-12-26
Status: Proposed (awaiting approval)

## Goal

Take one small, safe step beyond the isolated Blood pilot: port four pure, low-risk
Node host modules to a single Blood sidecar and put them behind the existing Node
APIs as an opt-in path. The default path stays the existing JavaScript and stays
byte-identical. This produces parity, latency and packaging evidence before any
larger migration is considered.

This is **not** the requested >30% rewrite. It covers about 277 JavaScript lines
out of 32,871 lines in `app/host/server` (<1%). A larger rewrite needs a separate
sized plan and approval after this stage is measured.

## Non-goals

- No rewrite of >30% of the repo or backend; no deadline promise for that.
- No changes to the C++/CUDA/HIP/Metal engine, Tauri shell, Python Terminal,
  installer, UI, crypto, TLS, secrets or network code.
- No production default-path change: with no Blood environment variables set,
  the existing JavaScript runs exactly as before.
- No packaging or shipping of a Blood binary in the app installer in Stage 1.
  The opt-in path uses an externally supplied sidecar binary; packaging is a
  separate decision after evidence.
- No `blood.cpp` borrowing/integration. The upstream `anomalyco/blood` tree has
  no C++ source files (0 `.cpp`, 6,228 `.blood` files); if a specific file is
  provided later, it can be evaluated separately.

## Scope

Four pure modules, chosen because they run at model load, refresh or settings
time (not on every chat request) and have no file/network/process I/O inside the
ported functions:

1. **`native-parallel.mjs` (~166 lines)** — the pure decision functions
   `slotGb`, `engineFacts`, `chooseParallel` (parallel-slot/MTP planning and
   exact note strings). Called when a model loads and on the retry path, not per
   request. The tiny config-splice helpers `applyParallel`/`withoutParallel`
   stay in Node so arbitrary config object keys and key order are preserved.
2. **`engine-version.mjs` (~42 lines)** — `parseEngineVersion`, `engineTooOld`,
   the version/catalog evaluation behind `markEngine` and `engineRefusal`;
   pure version/catalog gating. Called during catalog refresh and install/load
   checks. The trivial field-extraction helper `lacksProgram` and catalog
   traversal stay in Node so unknown catalog fields are preserved.
3. **`slot-cache-policy.mjs` (~25 lines)** — `slotCacheMib`; pure budget
   arithmetic. Called when a model loads.
4. **`mac-memory.mjs` (~44 lines)** — `supportsMacMemory`, `formatPlanEnv`, and
   the plan/args/ui decision behind `applyMacMemory`; pure launch-config
   transform. Called when a model loads; `at` is passed explicitly from Node
   when omitted so the sidecar is deterministic. Node applies the sidecar's
   env/args/ui result to the original config so unknown fields survive.

Deliberately excluded for now: `api-paths.mjs` (request hot path; remains the
isolated pilot), `sensor-pace.mjs` and telemetry/device probes (polling hot
paths), and any stateful, filesystem, process or network module.

## Architecture

### Blood package

New isolated package `app/host/blood-sidecar/` (separate from
`app/host/blood-pilot/`):

- `package.blood`, `main.blood`, `parallel.blood`, `engine_version.blood`,
  `slot_cache.blood`, `mac_memory.blood`, sibling `*_tests.blood` files,
  `compare.mjs`, `README.md`, and generated ignore/metadata files.
- One executable, `strats-blood-sidecar`, built with Blood 0.0.23.
- Protocol: command name as the first CLI argument (for example
  `slot-cache.mib`), one JSON input object on stdin; one JSON response on
  stdout `{"ok":true,"result":...}` or `{"ok":false,"error":"..."}`; nothing
  else on stdout; exit 0 on success, 2 on usage/protocol/command errors.
- Blood functions are typed with `@derive(std.Json)` structs and mirror the
  JavaScript semantics, constants, rounding, defaults and note strings exactly.
- `input`/`result` contain only the fields each function uses; the Node wrapper
  normalizes optional fields before sending. Blood uses typed JSON structs, not
  dynamic JSON values, so for functions that receive arbitrary config/catalog
  objects the wrapper projects the fields Blood needs and applies Blood's
  returned decision/patch to the original object in Node. No filesystem,
  environment, clock or network access inside the sidecar functions (except
  reading stdin and writing stdout in `main`).

### Node bridge

New module `app/host/server/blood-sidecar.mjs`:

- Reads `STRATA_BLOOD_MODULES`: unset/empty (default) disables Blood entirely;
  a comma-separated list of `parallel`, `engine-version`, `slot-cache`,
  `mac-memory` enables selected modules; `all` enables all four.
- Binary path from `STRATA_BLOOD_BIN` (required when enabled; no implicit
  download). If enabled but the binary is missing or fails, the wrapper logs
  one warning and falls back to JavaScript unless `STRATA_BLOOD_STRICT=1`, in
  which case it throws. Strict mode is used by parity tests.
- Uses synchronous `spawnSync` with a 2 s timeout and bounded input/output,
  validates the response shape, and parses JSON. Synchronous calls are
  acceptable only because these four modules are load/refresh paths; latency
  will be measured and reported.
- Existing modules keep their JavaScript implementation and exported names.
  When their module is enabled, the exported function calls the sidecar and
  returns the Blood result; otherwise it calls the original JavaScript. No
  caller signature or return shape changes.
- `applyMacMemory` computes the default `at` timestamp in the Node wrapper
  before sending it when the caller omitted `at`, matching the JavaScript
  default.

### Packaging boundary

Stage 1 does not add the binary to the Tauri bundle or release build. A local
developer builds it with Blood and sets `STRATA_BLOOD_BIN`; README documents
the build command. This keeps the app's shipped default unchanged and leaves a
small, reversible integration seam.

## Verification

- Existing host test suite runs with no Blood env set and must produce the same
  results as before; default path must not spawn Blood.
- Blood unit tests cover all exported functions and edge cases (default/empty
  inputs, null/undefined behavior, non-ASCII model names, float boundaries,
  exact note/refusal strings, catalog transforms, timestamps).
- Node-vs-Blood parity script compares all fixtures (imported from the
  existing tests plus additions) with strict deep equality and exact
  `JSON.stringify` output where object key order matters. All must match.
- Opt-in Node tests set `STRATA_BLOOD_MODULES=all`,
  `STRATA_BLOOD_BIN=<built binary>`, `STRATA_BLOOD_STRICT=1` and exercise the
  real exported Node functions; they skip with a clear message if Blood or the
  binary is unavailable.
- Fallback test: with module enabled, a missing binary falls back to JavaScript
  when not strict and throws when strict.
- Measure and record: sidecar build result, binary size, per-call latency
  (median and p95 over repeated calls) against JavaScript on this machine, and
  the exact commands/results. Report failures and skipped checks honestly.
- Confirm `git diff` touches only the new Blood sidecar, bridge, minimal
  delegation edits in the four modules, tests and docs; no engine, UI, Tauri,
  Python or installer changes.

## Risks and mitigations

- **Pre-alpha toolchain / ownership gaps:** isolated sidecar, local JSON only,
  no secrets/crypto/TLS/network, fallback and opt-in guard.
- **Behavior drift:** exact fixture parity and existing tests; JS remains the
  fallback and default.
- **JSON number/string/key-order differences:** typed structs, explicit
  rounding, compare `JSON.stringify` where persistence depends on order.
- **Process-spawn blocking:** limited to load/refresh paths; timeout and
  measured latency; hot paths deliberately excluded.
- **Binary not shipped:** Stage 1 is a developer opt-in; packaging decision is
  deferred until evidence justifies it.
- **Fallback masking errors:** strict mode in tests; warn once in production
  fallback; docs state how to force strict.

## Rollback

Unset `STRATA_BLOOD_MODULES` (or remove `STRATA_BLOOD_BIN`) to return every
call to JavaScript; no rebuild required. Reverting the single feature commit
removes the sidecar, bridge, delegation edits, tests and docs. The existing
Blood pilot and all previous Strats features are untouched.
