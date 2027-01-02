# Qwen4 from the ThinhDrive USB drive: measured results

Date: 2027-01-02. Machine: Apple M5, 16 GB RAM, macOS 27.2.1. Engine: current
`feat/mac-tune-arena` source at `72d0cbe46`, geometry `q4_lite`, Release build
`engine/build-metal-q4lite-sync/strata` (includes the Blood arena planner).

Model (copied, never moved): `/Volumes/ThinhDrive/Strata-Models/`

- `Qwen4-35B-A3B-UD-Q4_K_XL/Qwen4-35B-A3B-UD-Q4_K_XL-00001-of-00002.gguf` (24.7 GB)
- `…-00001-of-00002.gguf.experts` (21.39 GB contiguous expert sidecar)
- `…-00002-of-00002.gguf` (11.52 GB, passed as `--ple-gguf`)
- `packs/qwen4-q4k/` (461 MB `dense.bin` + tokenizer), `qwen4-profile.bin`

The drive is exFAT over USB (`diskutil`: protocol USB, media type Generic,
solid-state flag unavailable). The copy pipeline measured ~116 MB/s writes;
the engine's expert reads measured ~95–140 MB/s effective.

The harness is `benchmarks/qwen4-usb/q4bench.py`. It spawns `strata --serve`,
tokenizes with the pack tokenizer, sends one `GEN`, parses `READY/PP/T/DONE`,
samples RSS/swap, and kills the process group. It never downloads anything.

## Result: it runs correctly, but the USB storage tier makes it unusably slow

Successful conservative run (`q4-usb-smoke2`):

| Metric | Value |
|---|---:|
| Context | 2048 cells |
| Prompt | 96 tokens |
| Generated | 8 tokens (finish `length`) |
| `READY` time | 75.4 s |
| Warm-up widths 1–4 | 12.5 / 11.4 / 4.6 / 4.3 s (32.8 s total) |
| Prompt time (`PP 95 96 …`) | 122.09 s |
| **Prompt speed** | **0.79 tok/s** |
| Decode time | 51.87 s |
| **Decode speed** | **0.15 tok/s** |
| Peak engine RSS | 6.0 GB |
| Arena | forced 1.0 GB budget; log reports 2.43 GB / 1152 slots after chunk rounding |
| Prompt buffers | 0.37 GB at chunk 256, inside the arena |

Eight distinct token ids were returned (`264 2526 18394 3136 314 20340 8404
17830`), no `ERR` lines, clean `QUIT`. The contiguous sidecar was used:
`experts read from /Volumes/ThinhDrive/…/Qwen4-….gguf.experts (one request per expert)`.

These numbers are storage-bound, not a language or CPU result. The streamed
MoE reads roughly one expert (~2.1 MB each; 10,240 experts in the file) per
routed slot. A 96-token prompt still touches most experts in each of the ~40
layers — order 15–20 GB of reads per prompt chunk by the geometry — and a
decode window reads order 2–3.5 GB. At the drive's ~0.1 GB/s effective rate
that is minutes per chunk and seconds per token. The internal SSD was
calibrated at ~4.9 GB/s in `terminal/strata_control/model_tiers.py`;
`docs/MACHINE_BUDGET.md` measures the smaller Qwen4 UD-Q2_K_XL at 14.5–17.1
tok/s decode on that internal SSD. The external drive is roughly 30–70×
slower for this read pattern. A larger arena cannot fix the first pass:
earlier Qwen3.8 profiling on this machine showed arena-alone hit rates near
zero at 1–3 GB; read-ahead, not residency, supplies most reuse.

## Failed aggressive run (`q4-usb-smoke`) — memory, not the drive

The app's performance plan (`qwen4ArenaPlan('performance', 16)` = 7.0 GB
arena / 4.1 GB keep) was tried first at context 8192, prompt 256, chunk 2048:

- `READY` 139.5 s; arena fill 7.0 GB / 3262 slots in 74.2 s at ~0.09 GB/s.
- Warm-up: width 1 **81.9 s**, widths 2–4 ~8.5/3.4/3.2 s, total 97 s.
- Only **150 MiB GPU free** when the request started (8191 MiB at the earlier
  INFO line); Metal paged working set to system memory.
- `GEN` produced `RESUME 0`, then the issue #29 watchdog aborted after ~70 s
  with `host at layer step 1; the GPU rang 0` and the process exited SIGABRT
  (`-6`) with zero tokens. Peak RSS 9.39 GB; system swap peaked ~13.0 GB of
  13.3 GB.

So on a 16 GB Mac with GUI apps already running, do **not** force a 7 GB
arena. The stable measured envelope from this session is:

- `--max-context 2048` (8192 likely fine with a small arena; not re-tested)
- `STRATA_METAL_ARENA_GB=1`–`2` (the planner rounds chunks up; watch the log)
- `STRATA_METAL_KEEP_FREE_GB=7`
- `STRATA_METAL_PROMPT_CHUNK=256`–`512` for the small-arena case
- `--spec 2`, no draft, no vision for diagnostics
- `STRATA_WATCHDOG_S=0` **only for unattended USB diagnostics** — the watchdog
  exists to kill hung GPU windows; restore the default on the internal SSD.

## What would make Qwen4 fast enough to tune on this Mac

1. Put the expert sidecar and GGUF shards on the **internal SSD**. The Mac
   originals are iCloud-dataless and re-materializing both shards needs
   ~36 GB free; the data volume had ~27 GB free at test time. Free disk first
   (or materialize one shard at a time), then run the same harness against
   `~/Documents/The Strats/qwen4-35b-a3b-q4k/UD-Q4_K_XL/`.
2. Or use a genuinely fast external drive: NVMe in a USB4/10 Gbps enclosure.
   This ThinhDrive behaves like a ~100 MB/s class SATA/HDD device for
   1–2 MB expert reads and is the bottleneck.
3. With internal storage, re-run the matrix (arena/keep, chunk, prefetch,
   spec) using `benchmarks/qwen4-usb/q4bench.py` and the DONE/PP lines;
   compare against `docs/MACHINE_BUDGET.md`.

## Reproduce

```sh
export PATH="/opt/homebrew/bin:$HOME/.blood/bin:$PATH"
cmake --build engine/build-metal-q4lite-sync --target strata -j 8

python3 benchmarks/qwen4-usb/q4bench.py \
  --engine engine/build-metal-q4lite-sync/strata \
  --pack "/Volumes/ThinhDrive/Strata-Models/packs/qwen4-q4k" \
  --model "/Volumes/ThinhDrive/Strata-Models/Qwen4-35B-A3B-UD-Q4_K_XL/Qwen4-35B-A3B-UD-Q4_K_XL-00001-of-00002.gguf" \
  --ple   "/Volumes/ThinhDrive/Strata-Models/Qwen4-35B-A3B-UD-Q4_K_XL/Qwen4-35B-A3B-UD-Q4_K_XL-00002-of-00002.gguf" \
  --profile "/Volumes/ThinhDrive/Strata-Models/qwen4-profile.bin" \
  --tag q4-usb-smoke2 --max-context 2048 --prompt-tokens 96 --max-new 8 \
  --env STRATA_METAL_ARENA_GB=1.0 --env STRATA_METAL_KEEP_FREE_GB=7 \
  --env STRATA_METAL_PROMPT_CHUNK=256 --env STRATA_WATCHDOG_S=0
```

Outputs land in `$Q4_RUN_DIR` (default `$TMPDIR/strata-q4-runs`, i.e.
`q4-runs/<tag>.{json,log}` under the per-user temp folder). `STRATA_REPO`
overrides the repo root used to import `strata_tokenizer`. Nothing here
modifies the drive's model files.
