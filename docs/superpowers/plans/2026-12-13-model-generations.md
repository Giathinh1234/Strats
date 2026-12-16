# Model Generations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild the Models screen into generation tabs with concrete version rows, where missing versions install through Strata Control and installed versions can be loaded safely.

**Architecture:** Control’s `/api/native` catalog becomes the source of truth. A small pure normalization module maps catalog families and installed models into generations, version rows, and a guard-derived load policy. The existing `ModelsScreen` keeps its custom Qwen4 sidecar card as the Qwen4 local-pack row and gains install/load actions through the existing `/api/native/operations` route.

**Tech Stack:** React 19 + TypeScript + Vite; Node built-in test runner with TypeScript type stripping for pure-module tests; Playwright for UI probes.

**Spec:** `docs/superpowers/specs/2026-12-13-model-generations-design.md`

## Global Constraints

- Repo `~/strata`, branch `feat/mac-tune-arena`, fork `Giathinh1234/Strats`.
- Source-only commits; exclude `macOS-schema.json`, `docs/shots/*`, `engine/third_party/metal-cpp/`.
- Never merge `origin/main`; upstream removed `app/thestats` and has heavy conflicts.
- No engine spawn when swap >= 1600 MB; prefer < 900 MB.
- Auto-load after install only when guard state exists, `swapUsedMb < 900`, `mode !== 'sport'`, and `reducedGb === 0`.
- Manual load is blocked when guard state is unavailable or swap >= 1600 MB; 900–1599 MB proceeds with a visible swap warning.
- Real installs go through `POST /api/native/operations` with `{ kind: 'install', args: { family, model, ... } }`. Never use `/api/models/:id/install`.
- Only catalog versions from Control’s trusted feed; no arbitrary quant tags such as an invented `q1`.
- Keep the custom Qwen4 sidecar card behavior: variant, context, engine choice, launch/stop, copy command, and risky-context warning.
- No full Rust/Tauri rebuild dependency for shipping UI; sync JS/server into the existing bundle.

## Review Focus

- **Guard unavailable:** the UI must not auto-load or manually load when `/api/machine-guard/state` cannot be read; pinned by Task 1 `loadPolicy` test and Task 3 Playwright unsafe case.
- **Swap between 900 and 1599 MB:** manual load still works, with a warning; auto-load does not; pinned by Task 1 `loadPolicy` test.
- **Sport+ mode:** `mode === 'sport'` disables auto-load even when swap is low; pinned by Task 1 `loadPolicy` test.
- **Same quant name from two sources:** base and Unsloth versions stay separate rows with source labels; pinned by Task 1 normalization test.
- **Installed model with no catalog entry:** it remains reachable under `Other installed`; pinned by Task 1 normalization test.
- **Partial/failed install:** job error is shown, no load is started, and the row stays “Not installed” or “Broken”; pinned by Task 3 Playwright failed-install case.
- **Host offline / empty catalog:** screen shows an honest empty state, not demo rows; pinned by Task 2 Playwright empty-catalog case.

---

### Task 1: Catalog types, normalization, and install helper

**Files:**
- Create: `app/thestats/src/features/models/modelCatalog.ts`
- Create: `app/thestats/src/features/models/modelCatalog.test.ts`
- Modify: `app/thestats/src/core/host/models.ts`
- Modify: `app/thestats/src/core/host/index.ts`

**Interfaces:**
- Consumes: `HostNativeState` and `MachineGuardState` from `core/host`.
- Produces:
  - `HostCatalogSize`, `HostCatalogFamily`, `HostCatalog` types in `core/host/models.ts`; `HostNativeState.catalog?: HostCatalog | null`.
  - `installNativeModel(family: string, model: string, options?: { context?: number; vision?: boolean }): Promise<unknown>` in `core/host/models.ts`, posting `{ kind: 'install', args: { family, model, ...options } }`.
  - `cancelNativeOperation(id: string): Promise<unknown>` in `core/host/models.ts`, posting to `/api/native/operations/${encodeURIComponent(id)}/cancel`.
  - In `features/models/modelCatalog.ts`: `ModelVersion`, `ModelGeneration`, `LoadPolicy`, `generationLabel(family: HostCatalogFamily): string`, `buildGenerations(native: HostNativeState | null, decodeTps: number, fallbackModels?: ModelInfo[]): ModelGeneration[]`, and `loadPolicy(guard: MachineGuardState | null): LoadPolicy`. `fallbackModels` is the offline demo list only.
  - `ModelVersion` fields: `key`, `generationId`, `generationLabel`, `family`, `familyTitle`, `model`, `id`, `label`, `source`, `about`, `downloadGb`, `fit`, `installed`, `ready`, `instanceId?`, `job?: HostNativeState['jobs'][number]`, `needsNewerEngine`.
  - `LoadPolicy` fields: `autoLoad: boolean`, `manualAllowed: boolean`, `warning: string | null`.

- [ ] **Step 1: Write the failing pure-module tests**

Create `app/thestats/src/features/models/modelCatalog.test.ts` using `node:test` and `node:assert/strict`. It imports `buildGenerations` and `loadPolicy` from `./modelCatalog.ts`.

Assertions:
- `generationLabel({ family: 'qwen4-35b-a3b', title: 'Qwen4 35B A3B', sizes: [] }) === 'Qwen4'`.
- `generationLabel({ family: 'unsloth', title: 'Qwen3.8-Flash-Next (Unsloth)', sizes: [] }) === 'Qwen3.8 Flash Next'`.
- `generationLabel({ family: 'swift', title: 'Swift', sizes: [] }) === 'Swift'`.
- Two families `qwen` and `unsloth` with the same `model` value produce two separate `ModelVersion` rows, with `source` values `base` and `Unsloth`.
- An installed model whose `model` is not in any catalog family appears in a generation with `id === 'other-installed'`.
- A catalog size with `fit_gb: 16` and `on_this_pc: false` maps to `fit === 'too-big'`.
- `loadPolicy({ mode: 'normal', swapUsedMb: 700, reducedGb: 0, ... }) === { autoLoad: true, manualAllowed: true, warning: null }`; fill remaining required `MachineGuardState` fields with harmless values.
- `loadPolicy({ mode: 'normal', swapUsedMb: 1100, reducedGb: 0, ... })` has `autoLoad: false`, `manualAllowed: true`, and a warning containing `1100` or `swap`.
- `loadPolicy({ mode: 'normal', swapUsedMb: 1600, reducedGb: 0, ... })` has `autoLoad: false`, `manualAllowed: false`.
- `loadPolicy({ mode: 'sport', swapUsedMb: 300, reducedGb: 0, ... })` has `autoLoad: false`.
- `loadPolicy(null)` has `autoLoad: false`, `manualAllowed: false`.
- `loadPolicy({ mode: 'normal', swapUsedMb: 300, reducedGb: 2, ... })` has `autoLoad: false`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd /Users/giathinh/strata/app/thestats && node --experimental-strip-types --test src/features/models/modelCatalog.test.ts`

Expected: FAIL because `modelCatalog.ts` does not exist.

- [ ] **Step 3: Implement catalog types and install helper**

In `app/thestats/src/core/host/models.ts`, add typed fields for catalog families/sizes matching the real `/api/native` payload: `id`, `model`, `about`, `download_gb`, `ram_needed_gb`, `fit_gb`, `on_this_pc`, `installed`, `experimental`, `images`, `imagesCapable`, `needsNewerEngine`, `local_files_path`. Add `installNativeModel` and `cancelNativeOperation` using the existing `send` helper.

In `app/thestats/src/core/host/index.ts`, export both helpers and the catalog types.

- [ ] **Step 4: Implement `modelCatalog.ts`**

Implement `generationLabel`, `buildGenerations`, and `loadPolicy`. Map family keys and titles per the spec. Use one row per catalog size. Match installed models by `installed.models[].model === size.id`. Derive `ready` from the installed model’s `ready` field. Derive `instanceId` from `native.instances` whose `model === size.id`. Derive `job` from the newest native job whose `model === size.id`. Label source `base` for `qwen`/`gyro` families, `Unsloth` for `unsloth`, and the family title otherwise. Fit: `fit_gb <= 12` → `fits`; `fit_gb <= 17` → `tight`; otherwise `too-big`; if `on_this_pc === false`, force `too-big`.

- [ ] **Step 5: Run tests to verify they pass**

Run: `cd /Users/giathinh/strata/app/thestats && node --experimental-strip-types --test src/features/models/modelCatalog.test.ts`

Expected: PASS, 10 tests or more.

- [ ] **Step 6: Typecheck**

Run: `cd /Users/giathinh/strata/app/thestats && npm run typecheck`

Expected: PASS with no errors.

- [ ] **Step 7: Commit**

```bash
git -C /Users/giathinh/strata add app/thestats/src/core/host/models.ts app/thestats/src/core/host/index.ts app/thestats/src/features/models/modelCatalog.ts app/thestats/src/features/models/modelCatalog.test.ts
git -C /Users/giathinh/strata commit -m "[GUI] catalog generation helpers for model browser"
```

---

### Task 2: Generation browser UI with Qwen4 local pack preserved

**Files:**
- Modify: `app/thestats/src/features/models/ModelsScreen.tsx`
- Modify: `app/thestats/src/styles/app.css`
- Create: `app/thestats/scripts/models-browser-probe.mjs`
- Modify: `app/thestats/package.json`

**Interfaces:**
- Consumes: `buildGenerations` and `ModelGeneration` from Task 1; existing `qwen4Status`, `launchQwen4`, `stopQwen4`, `qwen4ContextRisk`, `qwen4EngineChoice`; existing `MachineGuardState`.
- Produces: DOM hooks `.generation-tabs button`, `.generation-title`, `.version-card`, `.version-card__source`, `.version-card__state`, `.local-pack-card`; probe script `npm run probe:models` that runs against a host URL.

- [ ] **Step 1: Write a failing Playwright probe**

Create `app/thestats/scripts/models-browser-probe.mjs`. It launches Chromium from `process.env.CHROME` or the existing Playwright cache path, opens `process.env.BASE || 'http://127.0.0.1:47837'`, clicks the Models nav, and asserts:
- `.generation-tabs button` count is greater than 1.
- Clicking the button named `Qwen3.8 Flash Next` shows at least two `.version-card` rows with distinct `.version-card__source` values.
- `.local-pack-card` is not visible under Qwen3.8, but is visible when the `Qwen4` tab is selected.
- No console errors and no page errors are collected.

Add `"probe:models": "node scripts/models-browser-probe.mjs"` to `app/thestats/package.json`.

- [ ] **Step 2: Run the probe to verify it fails**

Run: `cd /Users/giathinh/strata/app/thestats && npm run probe:models`

Expected: FAIL because the DOM hooks do not exist yet.

- [ ] **Step 3: Replace flat model cards with generation tabs and version rows**

In `ModelsScreen.tsx`:
- Keep all existing Qwen4 state, launch, stop, copy, variant/context selectors, risky-context modal, and machine-guard/sidebar cards.
- Replace `modelCategory`, `categoryOf`, `categoryLabel`, `categoryOptions`, and `visibleModels` with `selectedGeneration` state initialized to `qwen4`.
- Compute `generations = buildGenerations(nativeFromState, decodeRef.current, hostLive ? undefined : DEMO_MODELS)`. Keep a separate `nativeState()` read in the fetch/poll effect so `buildGenerations` receives live jobs, instances, catalog, and installed data.
- Render `<div className="generation-tabs">` with one `<button>` per generation. Include generation id in `data-generation`.
- Render the selected generation’s heading as `.generation-title` and a short explanatory line.
- Render the Qwen4 local-pack card only when `selectedGeneration === 'qwen4' && qwen4?.present`; add class `local-pack-card` and keep all nested controls unchanged.
- Render each `ModelVersion` as `.version-card` with source shown in `.version-card__source` and status shown in `.version-card__state`. For now, use existing `Load` / `Install` button labels wired in Task 3.
- Keep the honest empty state when host is live but catalog/installed data are empty.
- Keep demo models only on the offline path, grouped into `Other installed` or a dynamic generation.

- [ ] **Step 4: Add CSS for the new browser**

In `app/thestats/src/styles/app.css`, add `.generation-tabs`, `.generation-title`, `.version-card`, `.version-card__source`, `.version-card__state`, `.version-card__meta`, and `.local-pack-card` following existing card/segmented patterns. Keep responsive behavior at the existing mobile breakpoint.

- [ ] **Step 5: Build and run the probe**

Run: `cd /Users/giathinh/strata/app/thestats && npm run typecheck && npm run build && npm run probe:models`

Expected: PASS; probe prints generation count, Qwen3.8 version/source pairs, Qwen4 local-pack visibility, and zero console errors.

- [ ] **Step 6: Commit**

```bash
git -C /Users/giathinh/strata add app/thestats/src/features/models/ModelsScreen.tsx app/thestats/src/styles/app.css app/thestats/scripts/models-browser-probe.mjs app/thestats/package.json
git -C /Users/giathinh/strata commit -m "[GUI] generation tabs for model browser"
```

---

### Task 3: Install, progress, and safe-use actions

**Files:**
- Modify: `app/thestats/src/features/models/ModelsScreen.tsx`
- Modify: `app/thestats/scripts/models-browser-probe.mjs`

**Interfaces:**
- Consumes: `installNativeModel`, `cancelNativeOperation`, `loadNativeModel`, `nativeState`, `machineGuardState`, `loadPolicy` from Tasks 1–2.
- Produces: version-row actions `Install`, `Installing…`, `Cancel`, `Use now`, `Loading…`, and status text derived from native jobs. No new host endpoint.

- [ ] **Step 1: Extend the Playwright probe with mocked install/load routes**

Extend `models-browser-probe.mjs` with a second page and `page.route('**/api/**', ...)` mocks so no engine or host mutation happens:
- `/api/health` returns `{ ok: true }`.
- `/api/models` returns `{ variants: [] }`.
- `/api/native` returns a catalog with one not-installed Qwen3.8 size and one installed Qwen3.8 size, plus `jobs: []`, `instances: []`.
- `/api/qwen4/status` returns `{ present: false }`.
- `/api/machine-guard/state` returns `{ mode: 'normal', swapUsedMb: 700, reducedGb: 0, ... }`.

Assertions:
- Clicking `Install` on the not-installed row issues `POST /api/native/operations` with `{ kind: 'install', args: { family: 'unsloth', model: 'UD-Q2_0' } }`.
- After a mocked running install job, the row shows `Installing…` and the job `summary`.
- After a mocked successful install job with safe guard state, a `POST /api/native/operations` with `kind: 'load'` is observed and the page navigates to Chat.
- On a second page with guard `swapUsedMb: 1600`, successful install shows `Installed — Use now`, and no `kind: 'load'` request is issued.
- On a third page with a mocked job `state: 'error'`, the row shows the job error and no load is issued.

- [ ] **Step 2: Run the extended probe to verify it fails**

Run: `cd /Users/giathinh/strata/app/thestats && npm run probe:models`

Expected: FAIL because install/load actions are not wired yet.

- [ ] **Step 3: Wire install and cancellation state**

In `ModelsScreen.tsx`, add `installingKey`, `installJobId`, and `actionLabel` state. Implement `installVersion(version)`:
- Call `installNativeModel(version.family, version.model)`.
- Store the returned job id.
- Poll `nativeState()` every 3 seconds for up to 20 minutes, updating the row label from the matching job `summary`.
- On job `state === 'error'`, toast the error and stop polling.
- On job success/removal, refresh state and attempt the safe-load step.
- Implement `cancelInstall(jobId)` using `cancelNativeOperation`.

- [ ] **Step 4: Wire safe load and post-install use**

Implement `useVersion(version, { afterInstall }: { afterInstall: boolean })`:
- Read `machineGuardState()` directly at action time; do not rely only on the 10-second poll.
- Compute `policy = loadPolicy(guard)`.
- If `afterInstall` and `!policy.autoLoad`, refresh state and leave the row as `Installed — Use now`.
- If manual action and `!policy.manualAllowed`, toast the guard reason and return without posting load.
- If `policy.warning`, toast it as a warning before posting load.
- Call `loadNativeModel(version.id)` and navigate to `chat` only after the operation returns.

- [ ] **Step 5: Run the probe to verify it passes**

Run: `cd /Users/giathinh/strata/app/thestats && npm run probe:models`

Expected: PASS with observed install payload, progress, safe auto-load, unsafe no-load, and failed-install no-load.

- [ ] **Step 6: Commit**

```bash
git -C /Users/giathinh/strata add app/thestats/src/features/models/ModelsScreen.tsx app/thestats/scripts/models-browser-probe.mjs
git -C /Users/giathinh/strata commit -m "[GUI] install and safely use model versions"
```

---

### Task 4: Full verification, bundle sync, and demo view

**Files:**
- Modify: none expected; verify and sync built artifacts only.

**Interfaces:**
- Consumes: all Tasks 1–3.
- Produces: verified app bundle and a first-install demo view.

- [ ] **Step 1: Run unit, typecheck, and build checks**

Run:
```bash
cd /Users/giathinh/strata/app/thestats
node --experimental-strip-types --test src/features/models/modelCatalog.test.ts
npm run typecheck
npm run build
```

Expected: all pass.

- [ ] **Step 2: Run host tests**

Run: `cd /Users/giathinh/strata/app/host && npm test`

Expected: existing suite remains green (previously 2628 pass / 0 fail).

- [ ] **Step 3: Run smoke and model probe against the live app**

Run:
```bash
cd /Users/giathinh/strata/app/thestats
CHROME=/Applications/Chromium.app/Contents/MacOS/Chromium BASE=http://127.0.0.1:47837 npm run smoke
CHROME=/Applications/Chromium.app/Contents/MacOS/Chromium BASE=http://127.0.0.1:47837 npm run probe:models
```

Expected: smoke exit 0; probe PASS; no console errors.

- [ ] **Step 4: Sync JS/server into the bundle**

Run:
```bash
cd /Users/giathinh/strata
rsync -a --delete app/thestats/dist/ app/host/dist/
rsync -a --delete app/thestats/dist/ "app/desktop/src-tauri/target/release/bundle/macos/The Strats.app/Contents/Resources/host/dist/"
cp app/host/server/qwen4-status.mjs "app/desktop/src-tauri/target/release/bundle/macos/The Strats.app/Contents/Resources/host/server/qwen4-status.mjs" 2>/dev/null || true
```

Expected: commands exit 0. Do not attempt a full Rust rebuild.

- [ ] **Step 5: Show the demo first-install view**

Open the bundle app and take a screenshot of the Models screen:
```bash
open "/Users/giathinh/strata/app/desktop/src-tauri/target/release/bundle/macos/The Strats.app"
```

Expected: app opens; `/api/health` returns 200; screenshot saved outside the source tree, e.g. `/tmp/strats-model-generations-demo.png`.

- [ ] **Step 6: Final source-only commit check and push**

Run:
```bash
git -C /Users/giathinh/strata status --short
git -C /Users/giathinh/strata diff --stat
git -C /Users/giathinh/strata push fork feat/mac-tune-arena
```

Expected: no excluded files staged; push succeeds. If no new source changes remain, report that the previous task commits were pushed.
