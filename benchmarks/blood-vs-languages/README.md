# Blood vs Rust, C++, Swift, Go (and JS/Python)

This folder measures whether Blood is faster than Rust and other fast languages on small, deterministic, CPU-only workloads that resemble parts of Strata's host and engine work.

It is a standalone benchmark. It does not change, build, start, or depend on the Strata engine, server, models, or the Blood sidecar. Nothing here touches a model file or GPU.

Measured results from the latest run on this machine are in [RESULTS.md](RESULTS.md). The raw run data is written to `.build/results.json` (ignored by git). One run is not a scientific study; rerun it on your machine before making a decision.

## What is measured

Three kernels, implemented in each language from the same written specification and checked against the same checksums:

1. `sampler`: top-k (40) + top-p (0.95) + min-p (0.05) + temperature sampling over 151,936 logits, including the exp/log math and a 64-bit LCG random draw.
2. `matvec`: a 2048 x 2048 int8 matrix multiplied by a 2048 int8 vector with int32 accumulators.
3. `sort`: copy and sort 500,000 deterministic u64 values.

Each program takes `<sampler|matvec|sort> [iterations]`, warms up once, times only the timed loop with a monotonic clock inside the process, and prints:

```
workload=<name> ns_per_iter=<float> checksum=<u64> [kept=<u64>]
```

Every implementation must print the same checksum (and `kept` for sampler) on the parity iteration counts. The harness refuses to report results if any implementation disagrees.

A fourth measurement runs a tiny launcher per language that reads stdin, writes `{"ok":true,"result":2048}\n`, and exits. This measures process spawn + stdio roundtrip latency and launcher binary size.

## Languages and build flags

| Folder | Language | Build command used by `run.mjs` |
|---|---|---|
| `cpp/` | C++20 | `clang++ -O3 -std=c++20 -mcpu=native` |
| `rust/` | Rust (checked and unchecked variants) | `rustc -C opt-level=3 -C target-cpu=native -C overflow-checks=yes/no` |
| `swift/` | Swift | `swiftc -O -whole-module-optimization` |
| `go/` | Go | `go build`, `CGO_ENABLED=0` |
| `blood/` | Blood 0.0.23 | `BLOOD_CPU=native blood build --release --opt 3 --lto thin` |
| `js/` | Node 26 (V8) | run directly as a script |
| `python/` | CPython 3.13 | run directly as a script |
| `launchers/` | min stdio launchers | same toolchains as above |

Blood's `blood` binary is taken from `$HOME/.blood/bin/blood`, or from `PATH` if that file is missing. Install Blood first if needed (`export PATH="$HOME/.blood/bin:$PATH"`).

## Run it

```sh
cd /Users/giathinh/strata
node benchmarks/blood-vs-languages/run.mjs
```

The script rebuilds every binary after deleting the old one, checks parity, runs timings with an untimed process warmup and repeated runs (median and p95), runs the `@overflow(wrap)` ablation, measures spawn latency, and writes `RESULTS.md` and `.build/results.json`. It uses no network, no model, and no GPU.

A full run takes about a minute on the test machine. The interpreted baselines use fewer iterations per run so the suite finishes in reasonable time; results are normalized to milliseconds per iteration.

## Result summary (Apple M5, 16 GiB, macOS 27.2, 2026-12-26)

Source: [RESULTS.md](RESULTS.md). Lower is better. Values are median ms per iteration.

| Implementation | sampler | matvec | sort |
|---|---:|---:|---:|
| C++ (clang++) | 0.075 | 0.055 | 7.10 |
| Rust checked | 0.076 | 1.038 | 4.25 |
| Rust unchecked | 0.076 | 0.046 | 4.28 |
| Swift | 0.109 | 1.121 | 22.59 |
| Go | 0.081 | 1.119 | 24.64 |
| Blood (default release) | 0.075 | 1.069 | 17.91 |
| Blood, matvec `@overflow(wrap)` | — | 0.055 | — |
| JavaScript (Node/V8) | 0.289 | 1.783 | 110.80 |
| Python (CPython) | 10.675 | 145.435 | 67.61 |

Short version:

- **Sampler:** Blood, C++ and Rust are effectively tied at about 0.075 ms per sample; Go follows at 0.081 ms and Swift at 0.109 ms.
- **Matvec:** with default safety checks, Blood (1.069 ms), Rust checked (1.038 ms), Swift (1.121 ms) and Go (1.119 ms) are close. C++ (0.055 ms) and Rust unchecked (0.046 ms) vectorize and are about 20x faster. Marking only Blood's matvec helper `@overflow(wrap)` brings Blood to 0.055 ms with the same checksum; Blood keeps overflow checks on by default in release builds, and this ablation shows that the checks are the main cost here.
- **Sort:** Rust is fastest at 4.25 ms and C++ next at 7.10 ms. Blood is 17.91 ms, faster than Swift (22.59 ms) and Go (24.64 ms), slower than Rust/C++. Python's C-implemented Timsort (67.61 ms) beats V8's number sort (110.80 ms) here.
- **Spawn + stdio roundtrip:** C++ 1.13 ms, Rust 1.25 ms, Blood 1.41 ms, Go 1.69 ms, Swift 2.12 ms. Node (29.0 ms) and Python (12.4 ms) pay interpreter startup. The Blood launcher binary is 151 KB (Rust launcher 468 KB, Swift 56 KB, C++ 36 KB, Go 2.21 MB).
- **Build wall time (warm caches):** Go 235 ms, Blood 140 ms, Rust 254-442 ms, C++ 445 ms, Swift 876 ms. Caches were warm, so this is a rough indicator, not a cold-build comparison.

## Fairness notes

- These are single-threaded CPU microbenchmarks. They do not measure Metal/CUDA, model loading, memory bandwidth for real model weights, or whole-engine behavior.
- C++ compiles without overflow/bounds traps by default. Rust is shown both with `overflow-checks=yes` (safe default) and `overflow-checks=no` (opt-out), because that single flag changes matvec by about 20x on this machine. Blood keeps checks on by default; the `@overflow(wrap)` row shows the opt-out equivalent for one kernel.
- Swift and Go keep their normal safety checks. Swift's standard `sort` and Go's `slices.Sort` on `[]uint64` are much slower than Rust/C++ on this workload; this measures the standard library implementations too, not only the compilers.
- JavaScript and Python are included as JIT/interpreter baselines. Their setup work (for example BigInt LCG generation) is outside per-iteration time, but inside the process wall time.
- The timings are medians of repeated process runs on one machine with background load around 1.7-1.9 during development. Treat small differences (under ~5%) as noise and rerun before drawing conclusions.
- `blood.cpp` (`Heman10x-NGU/llama.blood`) is a separate Blood project that rewrites part of llama.cpp. This benchmark does not use its source; it only tests the Blood compiler/runtime with equivalent kernels.

## Files

- `run.mjs` — build, parity check, timing, ablation, latency, report writer.
- `RESULTS.md` — generated tables from the latest run (committed).
- `blood/`, `cpp/`, `rust/`, `swift/`, `go/`, `js/`, `python/` — workloads.
- `launchers/` — minimal spawn latency launchers.
- `.gitignore` — excludes `.build/` and `*.bin`.
