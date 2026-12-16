# Model generations design

Date: 2026-12-13

## Intent

Rebuild the Models screen so it is organized the way the user thinks about models: a small number of generations/families (Qwen4, Qwen3.8 Flash Next, Inkling 2 Mini, and so on), each containing concrete versions/variants (Q4_K_XL, Q2_0, SQ-10, IQ1_M, etc.). A version that is not on the Mac should be installable from the trusted Hugging Face feed and then usable immediately.

The existing Qwen4-35B-A3B custom q4_lite block stays intact as the high-performance local Qwen4 variant. It is not a Control model and must not be treated like one. The Control-installed model cards stay available as versions under their generation.

## Goals

- Replace the current flat Models page with a generation → version browser.
- Show installed and not-installed versions from Control’s real catalog, with size, fit, and status.
- Keep the custom Qwen4 sidecar card and all of its variant/context controls inside the Qwen4 generation.
- Let the user install a missing version from Control’s pinned Hugging Face feed, see progress, then use it.
- After a successful install, load and open Chat only when the machine guard is healthy; otherwise leave it installed with a clear “Use now” action.
- Keep the existing app safety rules: no engine spawn when swap >= 1600 MB (prefer < 900 MB), no Q2 substitution, no silent use of untrusted or arbitrary quant tags.

Exact “healthy” rule for auto-load after install: the guard state is present, `swapUsedMb` is a number below 900, `mode !== 'sport'`, and `reducedGb === 0`. If any of those fail, the install still completes but the app does not spawn an engine; the version row says “Installed — Use now.” Manual “Use now” is blocked only when the guard reports swap >= 1600 MB or the guard state is unavailable; between 900 and 1599 MB it proceeds but shows a swap warning.

## Non-goals

- No arbitrary user-typed quant names such as “q1” unless they exist in Control’s trusted catalog. A version like “q1” is an example in the request, not a separate downloadable artifact.
- No new downloader that bypasses Control’s pinned hashes, license/notice checks, or installer state machine.
- No model deletion, conversion, quantization, or engine changes in this rebuild.
- No merging `origin/main`; upstream removed `app/thestats` and has heavy conflicts.
- No full Rust/Tauri rebuild dependency for shipping the UI; JS/server sync remains the working path in this environment.

## Constraints

- Repo `~/strata`, fork `Giathinh1234/Strats`, branch `feat/mac-tune-arena`.
- Source-only commits; exclude `macOS-schema.json`, `docs/shots/*`, `engine/third_party/metal-cpp/`.
- Existing Control data is the source of truth: `/api/native` catalog families and sizes, plus installed models and jobs.
- Real installs go through `POST /api/native/operations` with `{ kind: 'install', args: { family, model, ... } }`. The old `/api/models/:id/install` route refuses real downloads and must not be used.
- Existing load path: `loadNativeModel(model)` posts `{ kind: 'load', args: { model } }`.
- Swap/machine guard must be checked before a post-install load. If swap is >= 1600 MB or the guard reports a bad state, do not spawn the engine; show “Installed — Use now” instead.
- Preserve the Qwen4 custom sidecar behavior: launch/stop, engine choice, context choice, copy command, risk warnings.

## Approaches considered

1. **Control catalog as source of truth (chosen)** — Build generation tabs from `catalog.families[]`, group similar family titles into generations, and use Control’s `install` and `load` operations for missing/installed versions. This is the only path that actually downloads pinned Hugging Face files and gives real progress. It keeps the custom Qwen4 card as a special local variant. Tradeoff: available versions are limited to the trusted feed, so a made-up “q1” cannot be downloaded.
2. **Static display catalog** — Reuse `REAL_VARIANTS` / demo rows. Easy to render, but `models.install(id)` refuses real downloads in real-engine mode, so “install and use” would be fake. Rejected.
3. **New app-owned Hugging Face downloader** — Add a second download path in the UI/host. It would duplicate hash checks, installer state, and license handling, and risks writing untrusted files into the model store. Rejected.

## Chosen design

### Layout

```text
Models
[Qwen4] [Qwen3.8 Flash Next] [Inkling 2 Mini] [Hy4 Flash] [Ling 3.2 Air]

Qwen4
  Local pack (custom q4_lite engine)       Installed / Launch / Stop
    32k 64k 128k 256k 512k⚠ 1M⚠, engine A/B, copy command
  UD-Q4_K_XL (Control)                     Not installed / Install
  UD-Q2_K_XL (Control)                     Not installed / Install
  Compact                                  Installed but broken / Details

Qwen3.8 Flash Next
  Q2_0 · base                               Installed / Use now
  UD-Q2_0 · Unsloth                         Not installed / Install
  Gyro-S · Gyro                             Not installed / Install
  IQ3_XXS · base                            Not installed / Install
  UD-Q4_K_XL · Unsloth                      Not installed / Install
```

- A generation row/tab is derived from `catalog.families[]` and normalized:
  - `qwen4-35b-a3b` → **Qwen4**
  - `qwen`, `unsloth`, `gyro` with Qwen3.8 titles → **Qwen3.8 Flash Next**
  - `inkling-2-mini` → **Inkling 2 Mini**
  - `hy4-flash` → **Hy4 Flash**
  - `ling-3.2-air` → **Ling 3.2 Air**
  - any other catalog family → a dynamic tab titled from the family `title`; do not drop families.
  - installed models with no matching catalog family → an **Other installed** generation so installed cards stay reachable.
- Each catalog `size` is exactly one version row. Do not merge sizes with the same quant name from different families. A row shows version name, source/family title, short `about`, download size, fit (`fit_gb`/`on_this_pc`), and state (`Installed`, `Not installed`, `Broken`, `Loading`, `Downloading`).
- The tab set is every catalog family after normalization, not only the five named examples. The five named generations are the common/core tabs; dynamic families keep their own tabs.

### Version actions

- **Use now**: installed and ready → call `loadNativeModel(size.id)`, then navigate to Chat.
- **Install**: not installed → call native `install` with the family key and size `model`, poll jobs from `/api/native`, and render progress from the job `summary`/`result`.
- **Install and use**: after the job finishes successfully, check machine guard/swap. If safe, call `loadNativeModel(installedId)` and navigate to Chat. If unsafe, mark it installed and show “Use now”.
- **Details**: broken/size/context details remain available without starting a download.
- **Cancel**: active install jobs can be cancelled through the existing native operations path if exposed; otherwise show progress only.

### Qwen4 special generation

- Keep the current Qwen4 custom card content in the Qwen4 generation, not in a separate flat card.
- Add a compact “Control versions” section under it from the `qwen4-35b-a3b` catalog family.
- The custom q4_lite local pack is labeled as local; the catalog UD-Q4_K_XL is labeled as Control and is not assumed to be the same files.

### Data/helpers

- Add `installNativeModel(family, model, options?)` to `app/thestats/src/core/host/models.ts` and export it from `core/host/index.ts`.
- Add a small normalization module inside `features/models` for generation grouping, version row mapping, and state derivation.
- Keep polling via the existing `useNativeState` / `nativeState()` hooks; no new host endpoint is required for the first version.
- Use the existing machine-guard state for swap safety before post-install loads.

## What the builder should decide

- Exact CSS class names and responsive layout, following existing `app.css` patterns.
- Whether to auto-open Chat after a successful install+load; default yes when safety checks pass.
- How to word “not in trusted feed” when a user asks for a version not in the catalog.

## Verification

- `npm run typecheck` and `npm run build` in `app/thestats`.
- Live Playwright probe on the running app: generation tabs visible and clickable; Qwen4 custom card visible inside Qwen4; Qwen3.8 versions show installed/not-installed; Settings still has update controls; no console errors.
- Host test suite remains green if host files are touched.
- Sync dist/server to `app/host/dist` and the Tauri bundle `Contents/Resources/host/dist/`.
- Source-only commit and push to `fork feat/mac-tune-arena`.
