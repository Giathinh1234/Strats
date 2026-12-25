# The Strats: Server tab, auto SSD streaming, fine-tune, update fix, Hermes

Date: 2026-12-20. Author: agent draft for owner approval. Status: **awaiting approval**.

## Goal

Five pieces in the fork, with The Strats' own data kept separate from Strata:

1. A **Server** tab in the app showing and controlling the local lightweight server.
2. The local server stays **lightweight, background, OpenAI-compatible and MCP-capable**, and **auto-loads a model when it is called**.
3. Any installed model **too big for this Mac** automatically uses the SSD-streaming / low-RAM path instead of trying to pin everything in RAM.
4. A **Fine tune** action that finds the best settings for **GGUF** models through the existing Control tuner.
5. The **update bug** is fixed: The Strats must not offer or install upstream Strata app updates.
6. Rebuild the app and configure **Hermes** to use The Strats server and its MCP endpoint.

## Non-goals / honest limits

- **MLX is not supported by Strata's engine** (no MLX runtime anywhere in this repo). The fine-tune action covers installed GGUF models only; an MLX file is reported as unsupported rather than faked. Adding an MLX runtime would be a separate, much larger project.
- No model downloads or engine spawns in tests. No load test while swap is high.
- Do not move the Qwen3.8 files out of `~/Documents/Strata`.
- Never push `Niko1221/Strata`; push only `fork feat/mac-tune-arena` after verification.

## Design

### 1. Server tab + MCP endpoint
- New `server` route: `Route`, sidebar item, topbar entry, lazy `ServerScreen`.
- `GET /api/harness` gains `mcpUrl` and a short `background` description. The server is the app's existing Node host; no second listener or model loaded until a request arrives.
- New stateless **Streamable HTTP MCP** endpoint `POST /mcp` on the same host:
  - JSON-RPC 2.0: `initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`; JSON responses, no session required.
  - Tools: `strats_server_status`, `strats_list_models`, `strats_chat` (calls the existing `/v1/chat/completions` path so auto-load and tool forwarding are unchanged).
  - Bad methods/params return plain JSON-RPC errors; no shell or arbitrary URL tool.
- Server tab shows: running/waiting state, API base URL + copy, MCP URL + copy, "models load on first call", model list with loaded/available state, and Hermes / OpenAI-compatible snippets. A "Load" button may call the existing native load operation.

### 2. Auto SSD streaming for oversized models
- Pure helper in `native-resources.mjs` (e.g. `oversizeStreamingPlan(config, hardware, model)`): if the model's experts/weights do not fit comfortably in this Mac's RAM (for 16 GB: large expert store or weights over the safe share) and the config has no explicit memory mode, add the engine's existing low-RAM/mmap flags on the **launch copy only**: `--mmap-experts` + a bounded `--resident-budget-gib` (same conservative rule the existing retry uses). Never saved over the user's file, never applied to Qwen4's own fork path.
- Applied in `native-control.mjs` load path after `buildConfig` before writing the instance config. Existing `saferStart` retry remains as a second safety net. Include a reason string on the instance so the UI can show "streams from SSD".
- Tested with pure unit tests; no engine spawn needed.

### 3. Fine tune (GGUF)
- Add a "Fine tune" control to installed models in the Models screen (and a button/preset view in Server tab if cheap): Quick/Thorough, goal Speed/Room, use Chat/Coding. Starts the existing `/api/native/operations` kind `autotune`, follows job progress/summary, shows the result sentence and allows applying/removing saved presets via existing `/api/native/tune/*` routes. If the model is not tunable (no GGUF config / MLX), the UI says why.

### 4. Update bug
- Root cause: `tauri.conf.json` updater endpoints point at a missing fork repo (`Giathinh1234/Strata`, 404) and then upstream `Niko1221/Strata`; `/api/updates/check` also treats Control's upstream app verdict (`0.2.35`) as an app update for The Strats `0.1.2`.
- Fix:
  - `tauri.conf.json`: fork-only feed `https://github.com/Giathinh1234/Strats/releases/latest/download/latest.json`; remove the upstream endpoint.
  - `updates.mjs`: The Strats' app row comes only from its own updater/fork feed; ignore Control's upstream app verdict. A missing fork feed is shown as "no fork release feed yet", not a false update or scary error. Engine/Control update rows stay.
  - Settings copy: "Update The Strats"; button disabled unless a fork update exists.
  - Rebuild the Rust shell so the config change is in the bundle.

### 5. Hermes setup
- Back up `~/.hermes/config.yaml`, then change the local provider(s) from dead `47831` to The Strats host `http://127.0.0.1:47837/v1` (keep existing key/default `q2_0`), and add `mcp_servers.strats = {url: 'http://127.0.0.1:47837/mcp', enabled: true}`.
- Validate with Hermes CLI (`hermes mcp test strats`, status/list tools only — no model load while swap is high) and by curling `/mcp` directly. Print no secrets.

## Verification

- Host: `npm --prefix app/host test` (new tests for `/mcp` and oversized plan + update check).
- UI: `cd app/thestats && npm run typecheck && npm run build`; UI tests if present.
- Rebuild: `cd app/desktop && npm run build:app`, relaunch, confirm live `/api/health`, `/api/harness`, `/mcp` initialize/tools/list, `/api/updates/check` shows no upstream update.
- Hermes config parse + MCP handshake.
- Commit source-only to `feat/mac-tune-arena`, push `fork` only.

## Risks / rollback

- Updater change is config/JS only; revert commit restores old behavior. Hermes config is backed up.
- Streaming flags only alter the launch copy; a bad load can be retried/stopped in the app.
- Swap gate: still no engine/model spawn while swap is high; live verification uses `/mcp` tools/list and status only.
