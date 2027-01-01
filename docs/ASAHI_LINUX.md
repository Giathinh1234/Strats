# The Strats on Asahi Linux (host-only for now)

Asahi Linux is Linux running on an Apple Silicon Mac. The Strata engine uses Apple Metal,
which is available only on macOS. The Linux ARM64 engine package is built for NVIDIA DGX
Spark (GB10) graphics, so it cannot run on an Apple GPU either. There is no Strata inference
engine for Apple Silicon Linux yet.

The Strats host now runs on Asahi Linux in **host-only mode**. The web UI, Server tab, MCP
endpoint and status tools work. Model loading, chat, fine-tune and inference return a clear
error instead of trying to install or start an engine that cannot run. No CPU fallback is
claimed for Apple Silicon Linux.

This page describes source setup. No Linux machine was available when this was written, so
the steps below have **not** been live-tested on Asahi Linux; the shared host logic and the
refusal paths are covered by tests on a Mac. For an AI or developer picking up the work on
Linux, see [LINUX_AI_HANDOFF.md](LINUX_AI_HANDOFF.md) for git state, tests, architecture and
the measured engine limits.

## What works

- The browser UI at `http://127.0.0.1:47837/` (The Strats' own port; upstream Strata uses
  47831).
- The Server tab, including its host-only notice and the API/MCP addresses.
- `POST /mcp` JSON-RPC:
  - `initialize`
  - `tools/list`
  - `strats_server_status` (reports `hostOnly: true`, `engine: false`, no models)
  - `strats_list_models` (empty list)
  - `strats_chat` returns an MCP error result explaining that inference is disabled
- `GET /api/harness`, `GET /api/hardware`, `GET /api/control/status`, `GET /api/native`,
  `GET /api/updates/check` and settings routes.
- The Strats data folder follows the Linux XDG data directory:
  `${XDG_DATA_HOME:-~/.local/share}/ai.strats.desktop`.

## What is disabled on Asahi Linux

These routes return HTTP 503 with `{"error": "...", "code": "host_only"}`:

- `POST /api/native/operations` and other non-GET `/api/native` requests
- `POST /api/models/:id/load`, `.../install`, `.../cancel`
- `POST /api/runtime/load`
- `POST /api/chat/stream` and `POST /api/plan/start-goal`
- `POST /api/engine/from-file`, `POST /api/engines/use`, `POST /api/engines/remove`
- `POST /v1/chat/completions` (and other non-GET `/v1/*` requests)

`GET /api/updates/check` reports the engine as unavailable with `canInstall: false` and does
not offer the upstream desktop app. No engine component is downloaded or installed.

`terminal/setup.py` (and the Terminal's `strata install` path that calls it) stops on Asahi
Linux with exit code 2 and a plain message naming this page. `strata launch` also refuses an
engine start or launch plan with the same message; `strata launch --status`, `--list-presets`,
`--stop`, `--delete-preset` and `--show-key` still work. Generic `linux-aarch64` systems such as
the NVIDIA DGX Spark keep their CUDA support unchanged.

## Build and run from a source checkout

Requirements: Node.js 24.12 or newer, npm, and a checkout of this fork.

```sh
# From the repository root
npm --prefix app/thestats ci
node app/desktop/scripts/build-ui.mjs
cd app/host
npm ci
npm run host
```

`npm run host` runs `start-host.mjs`. It prints the Asahi host-only warning before the server
starts, sets `STRATA_STRATS=1`, `STRATA_PORT=47837`, `STRATA_BIND=127.0.0.1` and
`STRATA_UI_MODE=browser` when those are not already set, then starts `server/index.mjs` with
`--dist dist`. Open `http://127.0.0.1:47837/` in a browser on the same machine. To bind another
address or port, set `STRATA_BIND` or `STRATA_PORT` before starting; keep the default loopback
binding unless you have a reason to expose it.

## Why Linux can show “VRAM”

Linux accounting is not identical to macOS. The Asahi/DRM driver or the kernel may reserve GPU
memory, expose GEM buffer memory, or report a `mem_info_vram_total` value. If a tool says the
system “took 2 GB of RAM as VRAM”, that can be a real driver/GEM reservation or a DRM memory
reading.

It is still the same physical memory pool. On an Apple Silicon Mac there is no separate VRAM
stick: a 2 GB GPU reservation leaves less system RAM for the OS, model weights, KV cache and
scratch buffers. It is not an extra 2 GB on top of the machine's RAM, and it does not make a
37.6 GB model resident on a 16 GB machine.

The host reads standard DRM `mem_info_vram_*` files when present and labels Apple/Asahi GPU
memory as `memoryType: "system"` with `vramBacking: "system-ram"`. The Server tab shows the
reported amount, but the accelerator remains host-only because Strata has no Linux Apple-GPU
compute backend.

Useful commands when checking a specific Asahi install:

```sh
free -h
cat /proc/meminfo
for f in /sys/class/drm/card*/device/mem_info_*; do echo "$f"; cat "$f"; done 2>/dev/null
sudo dmesg | grep -iE 'drm|asahi|gpu|vram|carveout'
```

If the “2 GB VRAM” number comes from a different tool or path, paste that output into the Linux
AI handoff so the probe can be extended.

There is no Linux ARM64 desktop app package in this repository. The host-only path runs in
browser mode.

## Connect Hermes

The MCP endpoint works now, so Hermes can connect and read status. Chat and model requests
stay disabled until an engine backend exists. A minimal configuration:

```yaml
mcp_servers:
  strats:
    url: http://127.0.0.1:47837/mcp
    enabled: true
```

For the OpenAI-compatible address, point a provider at
`http://127.0.0.1:47837/v1`; requests will return the host-only error until inference is
available.

## Why there is no engine yet

- Strata's current Apple GPU engine is Metal, compiled only for macOS arm64.
- `terminal/strata_control/targets.py` lists `cuda` on `linux-aarch64` for the NVIDIA DGX
  Spark (GB10) package only; `metal`, `hip`, `sycl` and `cpu` are not listed for
  `linux-aarch64`.
- Apple's GPU on Linux (Asahi) needs a different compute stack and kernels; that work is
  outside this host-only change.

When an engine backend for Apple Silicon Linux exists, the host-only checks in
`app/host/server/platform-support.mjs` and `terminal/strata_control/targets.py` are the
places to update.
