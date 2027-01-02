# Python hot-path benchmark

Measures the Python that sits in front of the engine — tokenizer, prompt
prefix reuse, engine line parsing, and SSE framing — without starting the
engine or reading model weights.

```sh
# from the repo root, on the Mac (default pack path):
python3 benchmarks/python-hotpath/bench.py

# on the Linux / Asahi copy, point at the tokenizer on the drive:
python3 benchmarks/python-hotpath/bench.py \
  --tokenizer-dir /media/$USER/ThinhDrive/Strata-Models/packs/q2_0/tokenizer

# machine-readable:
python3 benchmarks/python-hotpath/bench.py --json
```

The script exits non-zero if `PromptEncoder` prefix reuse ever produces ids
different from a full encode.

## Measured on this machine

Apple M5, 16 GB, Python 3.13.7, Qwen3.8 `q2_0` pack tokenizer (248,320 tokens,
247,586 merges), 2027-01-02.

| Path | Measurement |
|---|---|
| Tokenizer load (build merge ranks) | 95 ms once per server start |
| Encode ~2k chars | 4.7 ms cold / 0.5 ms warm |
| Encode ~30k chars | 21.2 ms cold (1.43M tok/s) / 6.0 ms warm |
| Encode ~125k tokens (420k chars) | 41.5 ms cold (3.03M tok/s) / 25.7 ms warm |
| CJK 200k chars (~113k tokens) | 6.6 ms (17.0M tok/s) |
| Resent 126,510-token chat, first encode | 25.8 ms |
| Same chat with one new turn, prefix reuse | **1.32 ms (19.8x)**, ids identical to full encode |
| Full re-encode of that chat | 26.1 ms |
| Engine `T <id>` line parse | 56.5 ns/line |
| SSE JSON frame | 1.15 µs/frame |
| Common-prefix scan of two 400k-char prompts | 0.113 ms |

## What this means

The Python request path costs **well under 100 ms even for a 90k–125k-token
prompt**. The same prompt takes the engine hundreds of seconds because it
streams tens of gigabytes of experts from SSD. Per generated token the Python
frame work is ~1 µs against ~110–200 ms of engine time.

So a Rust/Go/Blood rewrite of `terminal/serve` or the tokenizer would not move
generation speed: the measured Python overhead is below 0.1% of a request.
The tokenizer already uses the fast algorithms — a heap-based O(n log n) BPE
for long words, a 200k-entry piece cache, and boundary-safe prefix reuse — and
the server's sleeps are retry/backoff and request-burst coalescing, not
per-token loops.

The speed work that matters stays in the engine and its storage path:

- expert SSD streaming volume and read-ahead accuracy
  (`engine/metal/src/engine/stream.cpp`),
- prompt chunking and the layer-major / super-chunk idea (read each layer's
  experts once per large token block instead of once per 1024-token chunk),
- contiguous `.experts` reads,
- KV cache size / quantization (`engine/metal/src/engine/window.cpp`).

See `docs/LINUX_AI_HANDOFF.md` for the full measured engine profile and
`docs/MAC.md` for the Metal tuning variables.

## What is intentionally not benchmarked here

- `terminal/setup.py` (15k lines): one-shot installer, network/disk bound.
- TUI screens and CLI rendering: not the token path.
- The engine itself: this benchmark never spawns it. Use the engine timing
  harness for prompt/decode tok/s; it needs local model weights.
