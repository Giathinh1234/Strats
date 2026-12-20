# Self-contained models, storage move, and harness API

Date: 2026-12-13
Status: proposed
Owner: The Strats (fork)

## Intent

Three fixes for The Strats:

1. A model that is still loading must not look like “no model” in Chat or Stats.
2. The app must work from its own folders; the model library can be moved between
   `~/Documents/The Strats` and `~/Documents/Strata` with a button, in both directions.
3. A small local API that a harness can call with tools and that auto-starts the
   named model.

## Root cause (verified in code)

`ChatScreen.send` waits at most 120 seconds for a loading native model, then shows
“No model is loaded yet…”. Native loads can take 5–10 minutes. `ModelsScreen.useVersion`
also posts a load and immediately says it is ready and opens Chat, so the user sees the
failure before the load finishes. The native instance and `/api/chat/stream` wiring is
otherwise correct.

## Goals

- Chat waits for the actual load job / instance, with progress and a specific error.
- Models “Use now” waits for ready before navigating; no premature success toast.
- `/api/health` exposes a small native-model summary so external readers can see the
  loading/ready model.
- `/v1/models` lists installed-but-unloaded Control models as available, not only
  loaded ones. Existing OpenAI/Anthropic `/v1` routes stay the API; named model IDs
  auto-load through the existing `autoLoadModel` path.
- A discovery endpoint (`/api/harness`) says the base URL, models, whether tools and
  auto-start are supported, and that model weights are user data.
- A Storage card in Models shows the current model folder and offers
  “Move to The Strats” / “Move back to Strata”. It uses the existing Control-backed
  `models-folder` plan/start API, with confirmation, job progress, cancel, and a
  running-model stop choice.

## Non-goals

- No new downloader; installs keep using Control’s trusted catalog and hashing.
- No arbitrary quant tags not present in the Control catalog.
- No per-file or per-model move in v1. Model files share packs, mmproj and draft
  assets; moving one can break another. The button moves the whole model library.
- No engine or model spawn during tests.
- No merge of upstream `origin/main`.

## Design

### 1. Loading state

- Add a shared helper in `ChatScreen` that treats a loading instance or a running
  native load job as “model is loading”; wait up to the host load window (15 min),
  refresh every 2 s, and surface job failure text. Only show “No model” when no
  load job/instance exists.
- In `ModelsScreen.useVersion`, after posting the load, poll `nativeState()` until
  the instance is ready or the job fails (15 min cap), then navigate. Toast “loading”
  immediately, “ready” only on ready.
- Keep the existing Qwen4 path unchanged; it already has its own status.

### 2. Own folder and move button

- The app already has its own model directory and own app data. Add a host GET
  `/api/native/models-folder` returning `{ current, strats, strata }`, computed from
  the user’s Documents folder.
- Add `planModelsFolder` / `startModelsFolder` helpers to the UI host client.
- Add a Storage card at the top of the Models list:
  - current folder;
  - two buttons, disabled for the current target;
  - confirmation modal explaining the whole library moves and running models stop;
  - start with `{ path, choice: 'move', stopRunning: true }`, poll the native job,
    show progress, refresh `/api/native` on completion;
  - “Move back” means the other of the two known folders.
- Qwen3.8 files may remain external until the user presses “Move to The Strats”;
  after a successful move the app’s config and `downloadDirectory` point at the new
  folder. No silent 66 GB move.

### 3. Harness API

- `GET /api/harness` (no auth beyond the host’s normal local rules) returns:
  `baseUrl` (`http://127.0.0.1:<port>/v1`), `apiKeyRequired` (false for loopback),
  `models` (id, label, loaded, installed, kind, context), `tools: true`,
  `autoStart: true`, and a one-line usage note.
- Extend `/v1/models` to include installed Control models that are not loaded, with
  `loaded: false` and a clear `status`, so a harness can choose an ID. Loaded
  instances and Qwen4 stay as they are.
- Auto-start is already in `routeInference`/`autoLoadModel`; tests lock the behavior
  and the new discovery payload. No new port or separate server process.

## Verification

- Host tests for `/api/harness`, `/v1/models` installed rows, health native summary,
  and models-folder GET/plan/start payloads.
- UI typecheck/build and Playwright probe for the storage card, move confirmation,
  and loading state.
- No engine/model spawn in tests. Live smoke only after a swap check.
- Sync built dist/server into the bundle, relaunch, check `/api/health`, commit
  source-only, push the fork.

## Open choices (safe defaults)

- Whole-library move (recommended) rather than per-model file moves.
- Qwen3.8 stays where it is until the user presses Move; the app itself has no
  hardcoded Strata path.
- `/api/harness` is loopback-only and unauthenticated, matching the existing host
  API; it does not expose a new network listener.
