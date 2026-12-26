# Blood vs Rust / C++ / Swift / Go benchmark results

Generated: 2026-12-26T05:52:27.962Z

- OS: Darwin 27.2.0 arm64
- CPU: Apple M5 (10 logical CPUs)
- Memory: 16.00 GiB
- Blood: blood 0.0.23 (#d1b78d0b, store vintage #ce5d0f30)
- Rust: rustc 1.96.0 (ac68faa20 2026-05-25)
- C++: Apple clang version 21.0.0 (clang-2100.3.34.2)
- Swift: Apple Swift version 6.4 (swiftlang-6.4.0.34.1 clang-2100.3.34.1)
- Go: go version go1.26.5 darwin/arm64
- Node: v26.5.0
- Python: Python 3.13.7

## Build time and binary size

| Implementation | Build flags | Build wall time (ms) | Binary bytes |
|---|---|---:|---:|
| C++ (clang++) | `clang++ -O3 -std=c++20 -mcpu=native` | 445.2 | 35272 |
| Rust checked | `rustc -C opt-level=3 -C target-cpu=native -C overflow-checks=yes` | 442.2 | 526184 |
| Rust unchecked | `rustc -C opt-level=3 -C target-cpu=native -C overflow-checks=no` | 254.2 | 525816 |
| Swift (swiftc) | `swiftc -O -whole-module-optimization` | 876.2 | 77176 |
| Go (gc) | `go build (gc default optimizations, CGO off)` | 234.8 | 2546162 |
| Blood | `BLOOD_CPU=native blood build --release --opt 3 --lto thin` | 140.3 | 201208 |
| C++ launcher | `clang++ -O3 -std=c++20 -mcpu=native` | 293.5 | 36480 |
| Rust launcher | `rustc -C opt-level=3 -C target-cpu=native` | 77.1 | 468000 |
| Swift launcher | `swiftc -O -whole-module-optimization` | 274.5 | 56544 |
| Go launcher | `go build (gc default optimizations, CGO off)` | 71.8 | 2214946 |
| Blood launcher | `BLOOD_CPU=native blood build --release --opt 3 --lto thin` | 136.1 | 151579 |

Builds ran sequentially after deleting the previous output. Compiler and Blood caches were warm; build times are wall-clock including process startup.

## Correctness parity

Each implementation is deterministic and must print the same checksum (and `kept` for sampler) on the same iteration counts.

| Workload | Parity iterations | Expected checksum | Results |
|---|---:|---|---|
| sampler | 5 | 215910 kept=190 | 8/8 implementations match |
| matvec | 2 | 18446744073703151686 | 8/8 implementations match |
| sort | 2 | 27043116990879010 | 8/8 implementations match |

## Per-iteration work time

Lower is better. Median (p95) milliseconds per iteration from each program's internal monotonic clock; setup and one untimed warmup are excluded. Iteration counts differ for the interpreted baselines so each process finishes in about the same order of magnitude; `ns_per_iter` is normalized per iteration.

| Implementation | sampler median (p95) ms | matvec median (p95) ms | sort median (p95) ms |
|---|---:|---:|---:|
| C++ (clang++) | 0.075 (0.075) [400 iters] | 0.055 (0.057) [150 iters] | 7.096 (7.119) [10 iters] |
| Rust checked | 0.076 (0.083) [400 iters] | 1.038 (1.081) [150 iters] | 4.254 (4.290) [10 iters] |
| Rust unchecked | 0.076 (0.083) [400 iters] | 0.046 (0.047) [150 iters] | 4.282 (4.314) [10 iters] |
| Swift (swiftc) | 0.109 (0.113) [400 iters] | 1.121 (1.125) [150 iters] | 22.585 (22.624) [10 iters] |
| Go (gc) | 0.081 (0.092) [400 iters] | 1.119 (1.122) [150 iters] | 24.635 (24.746) [10 iters] |
| Blood | 0.075 (0.076) [400 iters] | 1.069 (1.094) [150 iters] | 17.912 (19.261) [10 iters] |
| JavaScript (Node/V8) | 0.289 (0.290) [40 iters] | 1.783 (1.846) [8 iters] | 110.800 (111.736) [4 iters] |
| Python (CPython) | 10.675 (10.805) [5 iters] | 145.435 (147.280) [2 iters] | 67.611 (67.886) [4 iters] |

### Relative to the fastest measured implementation

| Implementation | sampler | matvec | sort |
|---|---:|---:|---:|
| C++ (clang++) | 1.00x | 1.20x | 1.67x |
| Rust checked | 1.02x | 22.48x | 1.00x |
| Rust unchecked | 1.02x | 1.00x | 1.01x |
| Swift (swiftc) | 1.45x | 24.27x | 5.31x |
| Go (gc) | 1.08x | 24.23x | 5.79x |
| Blood | 1.00x | 23.16x | 4.21x |
| JavaScript (Node/V8) | 3.85x | 38.60x | 26.05x |
| Python (CPython) | 142.46x | 3149.74x | 15.90x |

### Overflow-check ablation on matvec

Blood keeps integer overflow checks on in release builds by default. The annotated variant below marks only `matvec_one` with `@overflow(wrap)`; the algorithm and inputs are unchanged and the checksum is verified against C++. The same single Blood binary supports both rows.

| Matvec implementation | Median (p95) ms/iter | Relative to C++ |
|---|---:|---:|
| Blood default (checks on) | 1.069 (1.094) | 19.31x |
| Blood matvec `@overflow(wrap)` | 0.055 (0.056) | 0.99x |
| Rust checked | 1.038 (1.081) | 18.75x |
| Rust unchecked | 0.046 (0.047) | 0.83x |
| C++ (clang++) | 0.055 (0.057) | 1.00x |
| Swift | 1.121 (1.125) | 20.24x |
| Go | 1.119 (1.122) | 20.21x |

## Process spawn + stdio JSON roundtrip latency

Each launcher reads 29 bytes of stdin, writes a fixed JSON response and exits. Measured in Node with `spawnSync` (80 interleaved runs after 5 warmups), so the Node spawn overhead is common to every row.

| Launcher | Binary bytes | Median (ms) | p95 (ms) | Min (ms) |
|---|---:|---:|---:|---:|
| Blood launcher | 151579 | 1.408 | 1.571 | 1.246 |
| C++ launcher | 36480 | 1.131 | 1.317 | 1.030 |
| Rust launcher | 468000 | 1.252 | 1.391 | 1.161 |
| Swift launcher | 56544 | 2.123 | 2.283 | 1.924 |
| Go launcher | 2214946 | 1.687 | 1.834 | 1.558 |
| Node.js launcher | n/a (script) | 29.018 | 30.574 | 27.667 |
| Python launcher | n/a (script) | 12.423 | 12.790 | 11.423 |

## Notes and limits

- CPU-only microbenchmarks of deterministic sampler, int8 matrix-vector and 500k-element sort kernels. No Metal/CUDA, no language model, no Strata engine was started or timed.
- C++ and Rust unchecked compile without bounds/overflow traps; Rust checked, Blood (release keeps overflow checks), Swift and Go keep their default safety checks. The checked/unchecked Rust rows show how much that choice matters rather than claiming one language is uniformly faster.
- JavaScript and Python are included as interpreted/JIT baselines. Their iteration counts are lower to keep runs short; their setup cost is outside the reported per-iteration time but inside process wall time.
- Timings are single-machine medians over repeated process runs with interleaved order in the spawn-latency test. They are not a statistically rigorous or multi-architecture comparison.
- Sources: `blood/`, `cpp/`, `rust/`, `swift/`, `go/`, `js/`, `python/`, `launchers/`; reproduce with `node benchmarks/blood-vs-languages/run.mjs`.
