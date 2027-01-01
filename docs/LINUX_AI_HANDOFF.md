# Handoff for an AI working on The Strats on Linux

This page is for an AI assistant (or a person) who picks up The Strats on an Asahi Linux
machine. Read [ASAHI_LINUX.md](ASAHI_LINUX.md) first for the host-only behavior and the short
setup steps. This page adds the git state, build commands, architecture, measurements, and
known limits.

No Linux machine was available while the host-only changes were written. The host logic and
refusal paths were tested on a Mac with simulated Asahi detection. Nothing here has been run
on real Asahi Linux hardware yet; check every Linux-only assumption before trusting it.

## Git: where the work lives

- Repository: `/Users/giathinh/strata` on the Mac; clone it on Linux from the fork.
- Fork (the only place to push):
  `https://github.com/Giathinh1234/Strats.git`
- Upstream (`origin`): `https://github.com/Niko1221/Strata.git`. Never push to `origin`.
- Branch: `feat/mac-tune-arena`.
- Remote policy: push only `fork` (`git push fork feat/mac-tune-arena`). Never merge upstream
  pull request #7828. Keep the fork self-contained and do not open upstream pull requests
  from this work without the owner's decision.
- Set up a fresh checkout:

  ```sh
  git clone --branch feat/mac-tune-arena https://github.com/Giathinh1234/Strats.git
  cd Strats
  git remote add fork https://github.com/Giathinh1234/Strats.git   # if not already set
  git remote -v
  ```

- The branch already contains these changes (newest first at the time of writing; run
  `git log --oneline -20` for the exact current HEAD):
  1. `2863a50ac` adds the read-only Hy4 IQ2_XXS generated-table CTest guard and documents
     `-DSTRATA_BUILD_HY4_FLASH_METAL=ON` as experimental/non-default.
  2. `dd71526e3` plus the follow-up identity refinement add
     `engine/metal/src/engine/hardware_profile.h`: a pure, tested Apple chip/RAM profile table.
     Base M5/16 uses `apple-m5-16gb-v1`; M1–M4/16 use `apple-small-16gb-v1`. Both keep the 1024
     prompt default, cap adaptive prompt chunks at 2048, and feed the existing IO/prefetch
     defaults. Explicit `STRATA_METAL_*` variables still override it.
  3. `1853a249c` makes the Asahi warning immediate in `start-host.mjs` and blocks
     `strata launch` engine starts/plans while leaving status/list/stop/key commands usable.
  4. `a07f4402c` host-only Asahi Linux support and `docs/ASAHI_LINUX.md`.
  5. Metal engine speed work: adaptive streaming prompt chunks, tiled QSA score scratch,
     short-prompt prefetch skip, and releasing standalone prompt scratch between prompts.
  6. A standalone CPU benchmark comparing Blood, Rust, C++, Swift, Go, JavaScript and Python.
  7. An opt-in Blood sidecar in the host (`app/host/blood-sidecar/`).
  8. `engine/blood/arena_budget/`: the engine's expert-arena memory/storage budget planner,
     rewritten in Blood and linked into the Metal engine through a C ABI, with the old C++
     header kept as a fallback.
  9. The earlier Strats feature set: Server tab, `/mcp`, fork-only app updates, port
     separation (The Strats uses 47837, upstream Strata uses 47831), and the Mac bundle.

Check the actual state with `git log --oneline -15` and `git status`. Do not commit these
pre-existing dirty artifacts that may be in a Mac working tree: `macOS-schema.json` under
`app/desktop/src-tauri/gen/schemas/`, `app/thestats/docs/shots/*.png`, any `.DS_Store`,
`.critic-report.md`, `.standalone-audit.md`, `engine/third_party/metal-cpp/`, and
`app/host/undefined/`. `engine/build-*` and `app/host/dist` are generated and ignored.

## What works on Asahi Linux today (host-only)

The host starts without a control Python process or engine. On Asahi it reports
`hostOnly: true` and refuses inference clearly.

- Web UI and Server tab: `http://127.0.0.1:47837/`
  (default loopback only; `STRATA_BIND` and `STRATA_PORT` can override).
- `POST /mcp`: stateless JSON-RPC. Tools: `strats_server_status`, `strats_list_models`,
  `strats_chat`. Status reports `hostOnly: true`, `engine: false`, no models; the model list
  is empty; `strats_chat` returns an MCP error result instead of calling inference.
- Status routes: `GET /api/harness`, `GET /api/hardware`, `GET /api/control/status`,
  `GET /api/native`, `GET /api/updates/check`, and settings.
- Data folder: `${XDG_DATA_HOME:-~/.local/share}/ai.strats.desktop`.
- Refused routes return HTTP 503 with `{"error": "...", "code": "host_only"}`:
  non-GET `/api/native*`, `/api/models/:id/install|cancel|load`, `/api/runtime/load`,
  `/api/chat/stream`, `/api/plan/start-goal`, `/api/engine/from-file`,
  `/api/engines/use|remove`, and non-GET `/v1/*` requests.
- `GET /api/updates/check` reports the engine as unavailable (`canInstall: false`) and never
  offers the upstream Strata desktop app or an engine download.
- `terminal/setup.py` stops on Asahi Linux with exit code 2 and a message pointing here.
  `strata launch` also refuses an engine start or launch plan through
  `targets.host_only_launch_reason(vars(args))`; `--status`, `--list-presets`, `--stop`,
  `--delete-preset` and `--show-key` remain available. The generic `linux-aarch64` backend
  matrix is unchanged, so NVIDIA DGX Spark (GB10) CUDA support still works on non-Apple ARM64 Linux.
- `npm run host` prints the same warning before the HTTP server starts. It explains that Linux
  may label system-RAM-backed DRM/GEM memory as VRAM, but that is the same physical pool and the
  Apple GPU compute backend is still absent.
- Linux DRM probes in `app/host/server/device-probes.mjs` recognize Apple vendor `0x106b` and
  Apple device-tree compatible strings. They read `mem_info_vram_total`/`mem_info_vram_used`
  when present and mark Apple/Asahi memory as `memoryType: "system"`,
  `vramBacking: "system-ram"`, and `backend: "none"` for Strata compute.

Detection lives in `app/host/server/platform-support.mjs` (`appleSiliconLinux`,
`hostOnlyStatus`, `stratsAppDataDir`), `app/host/server/device-probes.mjs`
(`parseDrmGpu`, `detectDrmGpus`), and `terminal/strata_control/targets.py`
(`apple_silicon_linux`, `host_only_reason`). Tests can force the mode with
`STRATA_TEST_ASAHI_LINUX=1`; that hook is for tests only.

## Build and run on Linux

Node.js 24.12 or newer is required by `app/host`.

```sh
# From the repository root
npm --prefix app/thestats ci
node app/desktop/scripts/build-ui.mjs
cd app/host
npm ci
npm run host
```

`npm run host` runs `start-host.mjs`, which sets `STRATA_STRATS=1`, `STRATA_PORT=47837`,
`STRATA_BIND=127.0.0.1`, and `STRATA_UI_MODE=browser` only when those are not already set,
checks that `dist/index.html` exists, and starts `server/index.mjs` with `--dist dist`.

Host tests (no model or engine is spawned):

```sh
cd app/host
npm test
# If the flaky visual-browser/CDP test fails once, rerun just that file:
node --test tests/visual-browser.test.mjs
```

Python checks (system Python may not have pytest; use unittest when it does not):

```sh
python3 -m unittest terminal.tests.terminal.test_asahi_linux terminal.tests.terminal.test_linux_aarch64
# When pytest is installed:
python3 -m pytest terminal/tests/terminal
```

The focused Asahi host tests are `app/host/tests/asahi-host-only.test.mjs` and
`app/host/tests/drm-memory-accounting.test.mjs`. They cover detection, DRM VRAM/system-memory
accounting, data folder selection, hardware/harness output, MCP tools, and every refused route.

### Hermes

```yaml
mcp_servers:
  strats:
    url: http://127.0.0.1:47837/mcp
    enabled: true
```

For a client that expects an OpenAI provider, use `http://127.0.0.1:47837/v1`. Chat requests
will receive the host-only error until a real engine exists.

### Blood toolchain and Blood packages

Blood 0.0.23 was used on the Mac. Install the official pre-alpha toolchain on Linux:

```sh
curl -fsSL https://github.com/anomalyco/blood/raw/HEAD/tools/install/install.sh -o install.sh
sh install.sh
export PATH="$HOME/.blood/bin:$PATH"
blood --version
```

Blood is pre-alpha and has no backward-compatibility promise. Pin or record the compiler
version you use. Run the existing Blood packages:

```sh
cd app/host/blood-sidecar
blood test && blood check && blood lint

cd ../../../engine/blood/arena_budget
BLOOD_CPU=native blood test
BLOOD_CPU=native blood check
BLOOD_CPU=native blood lint
blood build --release --opt 3 --emit staticlib \
  --emit-header /tmp/strata_blood_arena.h -o /tmp/libstrata_blood_arena.a
```

`blood build` can leave a stray file named `blood: 4` in the package folder on macOS; it is
ignored. If `blood build` is launched by an x86_64 Ninja under Rosetta on a Mac, archiving can
fail with an `xcrun ... need x86_64` error; running Blood directly from an arm64 shell, or
configuring CMake with the arm64 Ninja (`/opt/homebrew/bin/ninja` here), avoids that.

## Architecture map

| Path | Role |
| --- | --- |
| `app/thestats/` | React UI (including `src/features/server/ServerScreen.tsx`); built into `app/host/dist`. |
| `app/desktop/scripts/build-ui.mjs` | Builds the UI and copies it into `app/host/dist`. |
| `app/host/server/index.mjs` | Node HTTP host: web UI, `/api/*`, `/v1/*`, `/mcp`; port rules and host-only guards. |
| `app/host/server/platform-support.mjs` | Asahi detection, host-only status text, Linux/macOS/Windows data folder. |
| `app/host/server/hardware.mjs`, `harness-info.mjs`, `mcp-http.mjs`, `updates.mjs` | Hardware verdict, harness descriptor, MCP tools, fork-only update policy. |
| `app/host/server/native-control.mjs`, `control-runtime.mjs` | Starts/controls the Python control process and engine; disabled in host-only mode. |
| `app/host/blood-sidecar/` | Blood JSON sidecar and bridge for four pure host modules (slot cache, engine version, parallel, Mac memory), opt-in with `STRATA_BLOOD_MODULES`. |
| `app/host/blood-pilot/` | Small isolated Blood pilot for the API path alias rule. |
| `terminal/` | Python Terminal, control/setup code (`strata_control/targets.py`, `setup.py`, `serve/`). |
| `engine/src/`, `engine/include/` | C++ engine core, quantisation, scheduling, CPU/CUDA/HIP/SYCL backends. |
| `engine/metal/` | Apple Metal engine (`src/engine/window.cpp`, `stream.cpp`, `arena_budget.h`, `hardware_profile.h`, kernels, tests). Only builds on macOS. |
| `engine/metal/src/engine/hardware_profile.h` | Pure chip/RAM formula table (`apple-small-16gb-v1`, etc.); env vars remain overrides. |
| `engine/blood/arena_budget/` | Blood rewrite of the expert-arena memory/storage budget planner, exported as a C ABI static library. |
| `benchmarks/blood-vs-languages/` | Measured CPU comparison of Blood, Rust, C++, Swift, Go, JS and Python. |
| `docs/` | User and developer docs; specs/plans under `docs/superpowers/`. |

## Why Asahi has no engine yet

- Strata's Apple GPU engine is Metal (`engine/metal/`), compiled only for macOS arm64.
- `terminal/strata_control/targets.py` lists `cuda` for `linux-aarch64`, and that package is
  built for the NVIDIA DGX Spark (GB10) only. `metal`, `hip`, `sycl` and `cpu` are not listed
  for `linux-aarch64`.
- There is no Apple GPU compute stack or Strata kernels for Asahi Linux. An inference backend
  for Apple Silicon Linux would need new GPU work (for example Vulkan/OpenCL or another
  supported stack) and new kernels; it does not exist in this repository.
- Do not turn off the host-only refusal until a real engine can load and answer on Asahi.
  Update `platform-support.mjs`, `hardware.mjs`, the route guards in `index.mjs`, and
  `targets.py` together, and add tests that use a fake engine rather than a real model.

## Engine memory, storage and speed findings

All numbers below were measured on this Mac unless marked otherwise: macOS 27.2, Apple M5,
16 GB unified memory, 10 cores. The model was Qwen3.8-Flash-Next Q2_0, 37.6 GB across two
GGUF shards with streamed experts. No claim here is measured on Asahi.

- Targets the owner asked for: read a 90k-token prompt in under 15 seconds (about 6,000
  prompt tokens/s), and long-context decode at 25 tokens/s for Qwen3.8-Flash-Next and 30
  tokens/s for Qwen4-35B-A3B. None of these targets was reached on the 16 GB M5.
- Baseline from app logs (`~/Library/Application Support/ai.strats.desktop/install/strata-q2_0.log`):
  a fresh 90,609-token prompt took 897.7 s for 80,513 tokens read (89.7 tok/s), or 643.9 s
  for 81,294 tokens (126.3 tok/s) in another run. Decode was 5.1–8.5 tok/s, usually 5–6.
- Changes landed in the Metal engine:
  - QSA prompt scores are tiled in 256-row slices instead of allocating a full chunk row
    buffer; the full `XQ` buffer is skipped on the flash attention path.
  - Streaming prompt chunk size is chosen automatically from the largest chunk that fits the
    arena (`ExpertStream::region_fits`), instead of a fixed 1024 on machines under 96 GB.
  - A prompt shorter than `STRATA_METAL_PROMPT_PREFETCH_ALL_MIN` (default 97 rows) no longer
    prefetches every expert of the next layer; demand misses fetch only what is routed.
  - Standalone prompt scratch is released between prompts, and compiled prompt libraries are
    reused (`prompt_gemm_release`).
- Measured effect on the same Mac: a 2,560-token prompt went from 15.95 s (160 tok/s) on the
  installed baseline engine to 13.98 s (183 tok/s) in this tree. With a forced 3.2 GB arena
  the adaptive chunk was 2048 and the prompt took 13.62 s (188 tok/s). Greedy output tokens
  matched the baseline for 64- and 2,560-token prompts. A 256-token prompt with DFlash2
  speculation reached about 9.1 decode tok/s; process footprint dropped from 9.66 GB to
  7.58 GB after the prompt scratch was released. Those are short, noisy runs on a 16 GB
  machine, not a complete benchmark.
- What limits speed: the expert stream reads about 3.49 GB per 6-token decode window, with
  about 60.8% read-ahead hit rate and 39.2% demand misses. Host expert wait was about 224 ms
  of a 556 ms window. DFlash2 accepted 121/134 and 125/134 drafts (about 90–93%), so the
  draft model is not the bottleneck. For prefill, each 1024-token chunk streams most
  non-resident experts again (about 35 GB per chunk); that is why a 90k prompt takes minutes.
  Reaching under 15 s would require a layer-major or super-chunk scheme that reads each
  layer's experts once for many tokens, which is not implemented.
- Memory at 131k context: KV/QSA cache about 1.86 GB (about 14.2 KB per cell across 12 QSA
  layers; Metal hardcodes int8 K/V), dense weights about 2.36 GB, DFlash2 drafter about
  586 MiB, prompt buffers 1.24–2.06 GB depending on chunk (released after the prompt), and
  expert arena 0.8–3 GB depending on the memory plan. Lowering `--max-context` to 98,304 or
  65,536 saves roughly 0.5–1.2 GB.
- Storage: the Q2_0 model is 37.6 GB; an optional contiguous `<model>.experts` copy is
  34–40 GB on a Mac and is read with one `pread` per expert instead of three; the n-gram
  table is 28.8 GB. Keep at least tens of GB free before downloading or copying anything.
  The local Qwen4 files are in `~/Documents/The Strats/qwen4-35b-a3b-q4k/UD-Q4_K_XL/`; they
  were not live-benchmarked (the documentation baseline in `docs/MACHINE_BUDGET.md` used
  UD-Q2_K_XL and measured 14.5–17.1 tok/s on a 16 GB M5).
- The engine's environment switches include `STRATA_METAL_ARENA_GB`,
  `STRATA_METAL_KEEP_FREE_GB`, `STRATA_METAL_PROMPT_CHUNK`,
  `STRATA_METAL_PROMPT_PREFETCH_ALL_MIN`, `STRATA_METAL_PREFETCH`,
  `STRATA_METAL_IO_THREADS`, `STRATA_METAL_CONTIG`, `STRATA_METAL_TRACE`,
  `STRATA_METAL_PROFILE`, `STRATA_METAL_MEMDBG`, and `STRATA_METAL_STREAM_REPORT`.

### The Blood rewrite: `engine/blood/arena_budget/`

The part of the engine that decides how much memory the SSD-streaming expert arena may take
was rewritten in Blood. It was chosen because it controls the largest tunable memory/storage
area on the 16 GB Mac and is pure arithmetic, so it can be verified exactly.

- Blood source: `engine/blood/arena_budget/arena_budget.blood` plus
  `arena_budget_tests.blood`, `main.blood`, `package.blood`.
- The package contains no FFI and no engine calls. It exports 11 C ABI functions through
  `@export`: `keep`, `footprint_cap`, `resident_cap`, `footprint_base`, `avail`,
  `ple_reserve`, `budget`, `footprint_plan`, `resident_fits`, `shrink`, and `grow`.
  `ArenaMem` and `FootprintPlan` use `@repr(C)` structs.
- Build the static library and C header:

  ```sh
  blood build --release --opt 3 --emit staticlib \
    --emit-header /tmp/strata_blood_arena.h -o /tmp/libstrata_blood_arena.a
  ```

- `engine/metal/CMakeLists.txt` has option `STRATA_BLOOD_ARENA` (default `ON`). When a
  `blood` compiler is found (PATH or `~/.blood/bin/blood`, or `-DSTRATA_BLOOD_EXECUTABLE=...`),
  CMake builds the Blood static library into the build folder and compiles the engine with
  `STRATA_BLOOD_ARENA=1`. `engine/metal/src/engine/arena_budget.h` then calls the Blood C ABI
  and keeps the same C++ names and signatures. If Blood is missing or the option is `OFF`,
  the header includes `arena_budget_cpp.h`, the previous C++ implementation, so the Metal
  engine still builds everywhere.
- The C++ test `engine/metal/tests/arena_budget_test.cpp` is unchanged and was built and run
  against the Blood static library: all assertions passed. The Blood package's own seven
  tests pass, as do `blood check` and `blood lint` (0 findings).
- This is an exact functional port, not a measured speedup. On the 16 GB Mac the arena
  planner runs once at startup and is negligible compared with model loading and expert I/O.
  The C++/Metal kernels, KV cache and model reader remain C++; a full engine rewrite in Blood
  has not been done.

### Building the Metal engine on macOS (reference only; needs Metal)

```sh
cmake -S engine/metal -B engine/build-metal-flash -G Ninja \
  -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_C_COMPILER=/Library/Developer/CommandLineTools/usr/bin/clang \
  -DCMAKE_CXX_COMPILER=/Library/Developer/CommandLineTools/usr/bin/clang++ \
  -DMETAL_CPP_DIR="$PWD/engine/third_party/metal-cpp" \
  -DSTRATA_BUILD_TESTS=OFF \
  -DCMAKE_OSX_DEPLOYMENT_TARGET=15.0 \
  -DSTRATA_METAL_VERSION=0.1.84-metal \
  -DSTRATA_OWN_CPU_QUANT=ON
cmake --build engine/build-metal-flash --target arena_budget_test hardware_profile_test strata -j 8
./engine/build-metal-flash/arena_budget_test
./engine/build-metal-flash/hardware_profile_test
ctest --test-dir engine/build-metal-flash \
  -R 'arena_budget|hardware_profile|hy4_iq2xxs_grid_generated' --output-on-failure
```

`engine/metal` needs Apple Metal and will not build on Linux as it stands. The pure C++ tests are
registered with CTest by the Metal CMake project; GPU/model tests still require hardware and model
files. If CMake picks an old x86_64 Ninja from `PATH`, put `/opt/homebrew/bin` first or pass
`-DCMAKE_MAKE_PROGRAM=/opt/homebrew/bin/ninja`.

## Known limits and next steps for the Linux AI

1. **Engine backend for Asahi is still missing.** This is the first hard blocker. Do not
   claim inference works on Linux until there is a real backend and live-tested output.
2. **Host-only polish.** Review the Linux XDG paths, browser-mode UI, and `/mcp` behavior on
   real Asahi. The test hook `STRATA_TEST_ASAHI_LINUX=1` only simulates detection; add
   real-device checks when hardware is available.
3. **No ARM64 Linux desktop package.** The Tauri desktop app and AppImage scripts are not
   built for `linux-aarch64`; the supported Linux path is the browser host above.
4. **Engine speed on low-memory Macs.** `docs/MACHINE_BUDGET.md` and `docs/MAC.md` have the
   measured baselines. The next big prefill win is layer-major/super-chunk streaming; the
   next decode wins are better expert read-ahead, a contiguous `.experts` file where storage
   allows, and a quantised Metal KV cache (the Metal binding currently hardcodes int8 K/V).
5. **Blood is pre-alpha.** Keep the C++ fallback for `arena_budget.h`, record the Blood
   version, and do not put Blood on a critical path without parity tests and a measured win.
6. **Do not spawn models or engines in tests. Do not download or move model files from a
   test, and do not push to `origin`.**

## Paste-ready prompt for a Linux AI

```text
You are working on The Strats, a fork of Strata, on an Asahi Linux machine.

Repository: https://github.com/Giathinh1234/Strats.git
Branch: feat/mac-tune-arena
Push only to the fork remote; never push to origin (Niko1221/Strata) and never merge PR #7828.

Read docs/ASAHI_LINUX.md and docs/LINUX_AI_HANDOFF.md first. The Linux machine currently runs
the host-only mode: the Node host, browser UI, Server tab, and /mcp work on 127.0.0.1:47837,
but there is no inference engine backend for Apple Silicon Linux yet. Model load, chat,
fine-tune, and non-GET /api/native and /v1 routes must return HTTP 503 with code "host_only"
until a real engine exists on this machine.

Start by checking `git status`, `git log --oneline -15`, and the dirty files listed in the
handoff. Do not commit the dirty artifacts (screenshots, schema JSON, .DS_Store, audit notes,
engine/third_party/metal-cpp, app/host/undefined). Install the UI/host dependencies, build
the UI with `node app/desktop/scripts/build-ui.mjs`, and run the host with
`cd app/host && npm run host`. Run tests without spawning models or engines:
`cd app/host && npm test`; Python tests with `python3 -m unittest ...` if pytest is missing.

If you add an engine backend, make it load a small model safely, remove the host-only
refusal only in the paths that are actually backed by a working engine, update hardware
reporting/harness/MCP/control status, and add tests that do not download models. For Blood
work, use the official toolchain and keep a fallback; the arena budget planner in
engine/blood/arena_budget is the current example. Report measured numbers with hardware and
never claim an untested speedup.
```
