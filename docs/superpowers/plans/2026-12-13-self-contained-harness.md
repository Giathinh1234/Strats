# Self-contained model use, storage move, and harness API

Status: approved design in `docs/superpowers/specs/2026-12-13-self-contained-harness-design.md`.

## Goal

1. A model that is loaded in The Strats is recognised by Chat and usable, even while the load is still running.
2. The Models screen has a storage card that moves the whole model library between `~/Documents/The Strats/Models` and `~/Documents/Strata/Models`.
3. The host exposes a small discovery endpoint for harnesses, and `/v1/models` lists installed models that are not loaded yet. `/v1/chat/completions` keeps auto-loading and forwarding tools.

## Non-goals

- No per-model file moving. The existing Control whole-library move is the safe path.
- No new downloader and no model downloads during tests.
- No engine spawn or model load in automated tests.
- No merge of upstream `origin/main`.
- No Qwen3.8 physical move in this task; the storage card makes it possible later.

## Task 1 — Host discovery, installed rows, health summary

### Tests first

- Add `app/host/tests/harness-info.test.mjs`:
  - `nativeModelEntries` with one ready instance and two installed models: loaded ids and aliases appear once; installed-unloaded rows have `status.value === 'available'`, `meta.installed === true`, `meta.loaded === false`, and a context when known.
  - `harnessInfo` returns `baseUrl` ending in `/v1`, `apiKeyRequired: false`, `tools: true`, `autoStart: true`, and a model list that includes loaded, installed, and Qwen4 rows without duplicates.
  - `nativeSummary` returns ready/loading/idle from instances and prefers the default ready instance.
- Update `app/host/tests/native-models-context.test.mjs` and `native-models-meta.test.mjs` route assertions for the new `/v1/models` call.

### Implementation

- `app/host/server/native-models.mjs`
  - Extend `nativeModelEntries(instances, installed = [])`.
  - Loaded rows unchanged. Add rows for installed entries whose `model` is not already an id/alias:
    ```js
    {
      id: model,
      object: 'model',
      owned_by: 'strata',
      status: { value: entry.ready === false ? 'unavailable' : 'available' },
      ...(context ? { context_length: context } : {}),
      meta: { label, installed: true, loaded: false, ready: entry.ready !== false, ...(context ? { n_ctx: context } : {}) },
    }
    ```
  - Add `nativeSummary(state)`.
- Add `app/host/server/harness-info.mjs` with `harnessInfo({port, state, qwen4})`.
- `app/host/server/index.mjs`
  - Import `nativeSummary`, `harnessInfo`, and `modelFolderTargets` (Task 3).
  - `/api/health`: add `native: nativeSummary(native.state())`.
  - Add `GET /api/harness`.
  - Replace both `/v1/models` branches with one call:
    `nativeModelEntries(native.state().instances, native.state().installed?.models)` then append Qwen4 and dedupe by id.
  - Keep the existing loaded-instance and Qwen4-only paths working.

### Verify

`npm --prefix app/host test -- --test-name-pattern='harness|native model|models'`

## Task 2 — Wait for loads in Chat and Models

### Tests first

- Add `app/thestats/src/core/host/models.test.ts` using `node:test` and `--experimental-strip-types`:
  - `waitForNativeReady` resolves when the matching instance is ready.
  - Throws the job error for a recent failed load.
  - Throws a timeout message when no instance appears.

### Implementation

- `app/thestats/src/core/host/models.ts`
  - Add `waitForNativeReady(model, { readState = nativeState, timeoutMs = 15 * 60_000, pollMs = 2000 } = {})`.
  - Match an instance by `id`, `model`, or `apiModelId`; require `status === 'ready'`.
  - Throw a recent load job's `error`/`summary` when `state === 'error'`.
  - On timeout, throw `The model is still loading. Check Models in a moment.`
- Export it from `app/thestats/src/core/host/index.ts`.
- `app/thestats/src/features/chat/ChatScreen.tsx`
  - Change the loading deadline from `120_000` to `15 * 60_000`.
  - Inside the wait loop, break early on a recent `load` job in `error`.
- `app/thestats/src/features/models/ModelsScreen.tsx`
  - `useVersion`: toast `Loading <label>…`, call `waitForNativeReady(version.id)`, refresh native state, then toast ready and navigate to Chat.
  - Keep `afterInstall` auto-load policy unchanged.
- Also remove the duplicated `32k` option in the Qwen4 context `Segmented` (same value twice).

### Verify

`cd app/thestats && node --experimental-strip-types --test src/core/host/models.test.ts && npm run typecheck && npm run build`

## Task 3 — Storage card: move models both ways

### Tests first

- Extend `app/host/tests/models-folder.test.mjs` or add `app/host/tests/model-folder-targets.test.mjs`:
  - `modelFolderTargets` returns `Documents/The Strats/Models` and `Documents/Strata/Models` from a fake home.

### Implementation

- `app/host/server/model-directory-default.mjs`: add `modelFolderTargets({platform, home, env, read, windowsDocuments})`.
- `app/host/server/index.mjs`:
  - `GET /api/native/models-folder` returns `{ current: native.state().downloadDirectory ?? null, ...modelFolderTargets() }`.
- `app/thestats/src/core/host/models.ts`:
  - Add `ModelFolderInfo`, `modelFolderTargets()`, `planModelsFolder(path)`, `startModelsFolder(path, { choice = 'move', stopRunning = true })`.
- `app/thestats/src/core/host/index.ts`: export them.
- `app/thestats/src/features/models/ModelsScreen.tsx`:
  - Load folder info with the model fetch.
  - Add a `Storage` Card above the model list showing the current folder and two buttons: `Move to The Strats` and `Move back to Strata`; disable the button for the current folder and while a job runs.
  - Confirm with a `Modal`, then `startModelsFolder(target, { choice: 'move', stopRunning: true })`.
  - Poll `nativeState()` for `kind === 'models-move'`, show `summary`/progress, refresh folder info and models when done.
  - Handle errors with a toast; do not spawn any model.
- CSS: add only what is needed for the storage card/folder text, reusing existing card classes where possible.

### Verify

- `npm --prefix app/host test -- --test-name-pattern='models folder|models-folder|targets'`
- Playwright probe (mock `/api/**`) checks the two buttons, disabled current target, and confirmation modal. Extend `app/thestats/scripts/models-browser-probe.mjs` or add `scripts/self-contained-probe.mjs`.

## Task 4 — Full verification, bundle, commit, push

1. `npm --prefix app/host test` — expect 2630+ pass, 0 fail.
2. `cd app/thestats && npm run typecheck && npm run build`.
3. `node --experimental-strip-types --test app/thestats/src/features/models/modelCatalog.test.ts app/thestats/src/core/host/models.test.ts`.
4. Run the models/self-contained Playwright probe against a static `dist` server with mocked `/api/**`; assert no console errors.
5. Rebuild the bundle: `cd app/desktop && npm run build:app` (or sync `dist` and changed server files into the existing bundle if the Rust build is unavailable).
6. Relaunch The Strats, verify `/api/health` 200, `/api/harness` lists models, `/v1/models` includes installed-unloaded rows, and no engine is left running.
7. Commit source only; exclude `macOS-schema.json`, `docs/shots/*.png`, `.DS_Store`, `engine/third_party/metal-cpp/`, audit `.md` files, `app/host/undefined/`.
8. Push only `git push fork feat/mac-tune-arena`.

## Safety gates

- Never spawn an engine/model if swap used >= 1600 MB (prefer < 900).
- No model downloads during tests.
- No Q2 substitution and no invented quant tags.
- Report measured/verified facts only. Qwen3.8 full load remains unverified until tested under the swap gate.
