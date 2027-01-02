# START HERE — Linux agent handoff for the Strats fork

You are an AI agent starting work on this repository from a Fedora (Aurora) Linux machine,
likely Apple Silicon (Asahi). This file is your map. It was written by the previous agent
that built everything on the Mac side. Read it fully before changing anything.

Deep-dive docs (all in this repo):
- `docs/LINUX_AI_HANDOFF.md` — the long version of this handoff: architecture, commands, measurements, roadmap.
- `docs/ASAHI_LINUX.md` — how the host-only Asahi mode works and how to run it.
- `docs/MAC.md` — engine behavior and measurements on Apple Silicon macOS (Metal).
- `docs/AI_REFERENCE.md` — model families, APIs, hardware limits.
- `docs/MACHINE_BUDGET.md` — measured Qwen4 numbers on a 16 GB M5.

---

## 1. OURS vs ORIGINAL — read this twice

This repo is a **fork**. Two GitHub repos exist:

| Remote | URL | What it is | Rule |
|---|---|---|---|
| `fork` | `https://github.com/Giathinh1234/Strats.git` | **OURS.** All of our work lives here, branch `feat/mac-tune-arena`. | This is the **only** remote you may ever push to. |
| `origin` | `https://github.com/Niko1221/Strata.git` | **ORIGINAL upstream** (Niko1221/Strata, the real Strata project). | **NEVER push to origin. NEVER open/merge its PR #7828.** Fetch/read only, for reference. |

Check yourself at any time:

```sh
git remote -v          # fork = Giathinh1234/Strats (ours), origin = Niko1221/Strata (original)
git log --oneline -20  # our commits are on feat/mac-tune-arena
```

If `git remote -v` shows anything else, fix it before working:

```sh
git remote set-url origin https://github.com/Niko1221/Strata.git
git remote add fork https://github.com/Giathinh1234/Strats.git   # if missing
```

Never run `git push origin ...`. Push only `git push fork feat/mac-tune-arena` (or new feature branches).

### Our commit history (ours — all on `feat/mac-tune-arena`, all pushed to `fork`)

| Commit | What it is |
|---|---|
| `64415c31b` | The Strats app features: `/mcp` endpoint (`app/host/server/mcp-http.mjs`, tools `strats_server_status`, `strats_list_models`, `strats_chat`), Server tab UI, fine-tune UI, fork-only app updates (never offers upstream 0.2.35), port separation: The Strats uses **47837**, upstream Strata uses **47831**. |
| `57f8e8bc4` | Blood pilot: `app/host/blood-pilot/` (apiPath alias port, parity fixtures). |
| `677549d`..`9eaa4d4cd` | Blood sidecar Stage 1: `app/host/blood-sidecar/` ports 4 pure host modules (slot-cache, engine-version, parallel, mac-memory) to Blood 0.0.23 as an opt-in JSON sidecar (`STRATA_BLOOD_MODULES`, `STRATA_BLOOD_BIN`, `STRATA_BLOOD_STRICT`). Default JS path unchanged, spawns nothing. |
| `48c63e235` | CPU language benchmark study `benchmarks/blood-vs-languages/` (Blood/C++/Rust/Swift/Go/JS/Python, parity checksums). Conclusion: language choice is not the bottleneck. |
| `3c78c9afc` | Metal engine speed: tiled QSA score scratch, adaptive streaming prompt chunk (`ExpertStream::region_fits`), short-prompt prefetch skip (`STRATA_METAL_PROMPT_PREFETCH_ALL_MIN`, default 97). |
| `d67faf175` | Docs for the above. |
| `8f2fa712a` | Metal engine memory: release standalone prompt scratch between prompts (`prompt_gemm_release`), cache compiled prompt libs; debug envs `STRATA_METAL_MEMDBG`, `STRATA_METAL_PROFILE_EVERY`, `STRATA_METAL_STREAM_REPORT`. Footprint 9.66 → 7.58 GB after prompt. |
| `a07f4402c` | **Asahi Linux host-only mode**: detection (`app/host/server/platform-support.mjs`), graceful 503 `{code:"host_only"}` refusals for inference routes, XDG data dir, `npm run host` launcher, `setup.py` refuses engine install on Asahi (exit 2), docs + tests. |
| `a6d0d30fc` | Blood rewrite of the engine's memory planner: `engine/blood/arena_budget/` (C ABI staticlib), `arena_budget.h` wraps it, C++ fallback in `arena_budget_cpp.h`, CMake `STRATA_BLOOD_ARENA`. |
| `c1ec81d21`, `33c03443e` | Docs: `docs/LINUX_AI_HANDOFF.md`, arena notes. |
| `1853a249c` | Asahi immediate warnings: host banner, `strata launch` refusal (status/list/stop still allowed). |
| `dd71526e3`, `a25fed57f` | Apple hardware profiles in the engine: `engine/metal/src/engine/hardware_profile.h` — auto-selects `apple-m5-16gb-v1` / `apple-small-16gb-v1` / `apple-silicon-v1` / `generic-metal-v1` from chip + RAM, no user env needed. |
| `2863a50ac` | Hy4-Flash: guarded generated tables check + Metal build flag docs. |
| `a85f2461c` | Asahi DRM "VRAM" is reported as system RAM (`memoryAccounting: linux-drm-system-ram`) — Linux DRM shows GPU memory that is physically the same system RAM. |

Everything **not** in this table that came before `64415c31b` is the **original upstream Strata**
(Niko1221/Strata) — engine, host, terminal, docs. Respect it; don't rewrite it for fun.

---

## 2. What machine you are on

- This repo was developed on a MacBook (Apple M5, 16 GB unified memory) running macOS,
  and the Fedora/Aurora install is on the **same physical Mac** (dual boot: macOS + Fedora).
- On Fedora Apple Silicon (Asahi): the GPU is Apple AGX. Strata has **no engine backend for
  Apple GPUs on Linux yet**. Metal is macOS-only; the linux-aarch64 engine matrix only
  supports CUDA (DGX Spark GB10). So on Asahi this repo runs in **host-only mode**:
  web UI + MCP endpoint work, model inference is refused (HTTP 503, `{"code":"host_only"}`).
- The "VRAM" Linux may report (e.g. ~2 GB) is DRM/GEM accounting of the **same system RAM**
  — not extra discrete memory. We made the host report it honestly
  (`memoryAccounting: "linux-drm-system-ram"`).

### Reading the APFS "Aurora Fedora Remix - Data" volume from Fedora

This drive copy sits on an APFS volume. Fedora cannot read APFS out of the box. Options:

1. **Easiest — clone from GitHub instead** (if you have network): the fork is identical to this copy:
   ```sh
   git clone https://github.com/Giathinh1234/Strats.git && cd Strats && git checkout feat/mac-tune-arena
   ```
2. **Offline — apfs-fuse** (read-only, user-space, works on immutable Fedora via toolbox):
   ```sh
   toolbox create strats-xfer 2>/dev/null || true
   toolbox enter strats-xfer
   sudo dnf install -y git cmake make gcc-c++ fuse-devel zlib-devel bzip2-devel libattr-devel openssl-devel
   git clone https://github.com/sgan81/apfs-fuse && cd apfs-fuse && mkdir build && cd build
   cmake .. && make -j
   sudo ./apfs-fuse /dev/nvme0n1p3 /mnt/apfs   # partition holding "Aurora Fedora Remix - Data"
   # then copy /mnt/apfs/Strats to your home and work there
   ```
   Find the right partition with `lsblk` (look for the ~6 GB apple APFS partition).
3. Boot back to macOS and copy to an exFAT USB stick.

Aurora is an **immutable (rpm-ostree)** Fedora spin: install build tools inside a
`toolbox`/`distrobox` container, not on the host (`rpm-ostree install` is a last resort).

---

## 3. Repo layout (ours marked)

```
app/host/        Node.js host server + tests. OURS: /mcp endpoint, Asahi host-only mode,
                 Blood sidecar bridge (server/blood-sidecar.mjs), start-host.mjs launcher.
app/thestats/    React web UI ("The Strats"). OURS: Server tab (features/server/ServerScreen.tsx),
                 fine-tune modal, host-only banner.
app/desktop/     Tauri desktop shell (macOS/Windows/Linux app). OURS: fork-only updater, port 47837.
terminal/        `strata` CLI: setup, launch, serve (Python). OURS: Asahi launch refusal,
                 targets.py apple_silicon_linux detection.
engine/          C++ engine. Subdirs: metal/ (macOS Metal, big), sycl/, CUDA sources...
                 OURS: metal/src/engine/{window.cpp,stream.cpp} speed+memory work,
                 hardware_profile.h, arena_budget.h → Blood port in engine/blood/arena_budget/.
benchmarks/      OURS: blood-vs-languages CPU study.
docs/            Start with LINUX_AI_HANDOFF.md and ASAHI_LINUX.md (OURS).
```

Model files are **not** in the repo. They are staged next to the repo on this
drive: `/Strata-Models/` (see its `README.md` for the exact file list, byte
sizes and provenance). Qwen4-35B-A3B-UD-Q4_K_XL is complete (both shards +
`.experts` + pack + profile). The Qwen3.8-Flash-Next Q2_0 shards are gone
(deleted from the Mac on Dec 31, not recovered per the owner's choice); only
its support files (pack, drafter, vocabs) are staged. Do not download or move
model files without the owner's permission.

---

## 4. Build and test on Fedora (host-only path)

Requirements: Node ≥ 24.12 (in toolbox if needed). No GPU engine builds are possible on Asahi.

```sh
# Web UI
npm --prefix app/thestats ci
node app/desktop/scripts/build-ui.mjs      # builds the UI into app/host/dist

# Host server (host-only mode on Asahi starts automatically)
cd app/host && npm ci
npm run host          # binds 127.0.0.1:47837, web UI + /mcp; inference refused with 503 host_only

# Tests (no model/engine spawned — safe)
cd app/host && npm test                                  # full host suite (~2800 tests)
node --test tests/asahi-host-only.test.mjs               # Asahi behavior
python3 -m unittest terminal.tests.terminal.test_asahi_linux terminal.tests.terminal.test_linux_aarch64

# Blood packages (if you install Blood 0.0.23 — https://github.com/anomalyco/blood)
cd app/host/blood-sidecar && blood test && blood check && blood lint
cd engine/blood/arena_budget && blood test              # engine memory planner port
```

Engine (C++/Metal) builds only work on macOS; the Metal build dir on the Mac was
`engine/build-metal-flash` (gitignored). On Fedora, the open project is creating an
ARM64 backend (see §6).

---

## 5. Measured facts you should not re-derive (Apple M5 16 GB, Qwen3.8 Q2_0 streamed)

- Fresh long prompts: ~80–190 tok/s (90k-token prompt ≈ 644–898 s). Decode: ~5–9 tok/s
  (DFlash2 draft accepts ~90%; draft is NOT the bottleneck).
- The bottleneck is **SSD expert streaming**: each 1024-token prompt chunk streams ~35 GB
  of experts; decode reads ~3.49 GB/window with ~60% read-ahead hit (~224 ms host wait per
  6-token window).
- Memory: KV/QSA ≈ 14.2 KB/cell (~1.86 GB at 131k context), dense weights 2.36 GB,
  drafter 586 MiB, prompt scratch 1.24–2.06 GB (released after prompt since `8f2fa712a`),
  expert arena 0.8–3 GB. The user's speed targets (90k prompt < 15 s; 25–30 tok/s decode)
  were **not reached** on 16 GB — the gap is hardware/IO, not language choice
  (see `benchmarks/blood-vs-languages/RESULTS.md`).

## 6. The open engineering goal (why this handoff exists)

Make Strata's MoE models fast on **Apple Silicon Linux (Asahi/Fedora)**. There is no engine
backend there yet. The highest-value paths, in order:

1. **ARM64 CPU backend research**: the engine's CPU path excludes linux-aarch64
   (`terminal/strata_control/targets.py` BACKEND_MATRIX). Explore enabling/compiling the
   C++ engine with NEON/SVE on aarch64 and measure (llama.cpp-class dense models work on
   Asahi CPU; Strata's MoE streaming adds SSD IO constraints).
2. **Asahi GPU (Vulkan via Mesa)**: a Vulkan backend would be a large new project; study
   `engine/metal/` (works on Apple GPUs via Metal) as the reference for kernel semantics
   (MoE routing, GDN/QSA, DFlash2 drafts).
3. **Host/tooling polish on Fedora**: keep host-only mode honest, improve the hardware
   reporting (DRM/GEM memory accounting), package Node deps cleanly for Aurora.

Any engine change needs measured evidence (before/after on the same machine, same day) —
that is the repo's rule (`CONTRIBUTING.md`). Never claim a speedup you didn't measure.

---

## 7. Hard rules (from the repo owner)

1. **Push only to `fork`** (`Giathinh1234/Strats`), branch `feat/mac-tune-arena` or new
   feature branches. **Never push `origin`** (Niko1221/Strata). **Never merge PR #7828.**
2. Commit titles start with an area: `[Engine]`, `[GUI]`, `[TUI]`, `[Benchmark]`, `[Docs]`, `[Other]`.
3. One problem per PR; lead with problem → result → approach → validation.
4. No model downloads or engine spawns inside tests. Never move or delete the user's model
   files (`~/Documents/Strata` on the macOS side).
5. New features are opt-in; defaults stay byte-identical to the last release unless measured.
6. Uncommitted user junk on the Mac copy (screenshots, `.DS_Store`, `.critic-report.md`,
   `.standalone-audit.md`, `app/host/undefined/`, `engine/third_party/metal-cpp/`) was
   intentionally never committed. Keep it that way.
7. When unsure, ask the human before big refactors. Small, measured steps win.

## 8. First session checklist

```sh
git remote -v && git log --oneline -5      # confirm fork/origin and our commits
cd app/host && npm ci && npm test          # baseline green?
npm run host                                # host-only server up on 127.0.0.1:47837?
curl -s http://127.0.0.1:47837/api/harness | head -c 400   # hostOnly metadata
```

Then pick work from §6. Good luck. — the previous agent
