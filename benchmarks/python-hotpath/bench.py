#!/usr/bin/env python3
"""Measure the Python paths that sit in front of the Strata engine.

This is the answer to "is the Python slow?". It exercises, without starting a
model or the engine:

  1. pack tokenizer load + cold/warm encode at long-prompt size,
  2. CJK / minified-blob tokenization (the old O(n^2) BPE case),
  3. PromptEncoder prefix reuse for a resent multi-turn chat (the real
     long-conversation path: the client resends the whole history),
  4. the engine line-protocol token parse floor,
  5. SSE/JSON frame encoding (the per-token HTTP work),
  6. common-prefix scanning of two long prompts.

It never spawns the engine and reads no model weights: only the small
tokenizer files in a pack directory. Point it at another pack with
`--tokenizer-dir`. Results are printed as a Markdown table and JSON.

Usage:
  python3 benchmarks/python-hotpath/bench.py
  python3 benchmarks/python-hotpath/bench.py --tokenizer-dir /path/to/tokenizer
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO))

from terminal.tools.strata_tokenizer import Tokenizer, PromptEncoder, common_prefix_len  # noqa: E402

GB = 1_000_000_000


def now_ms() -> float:
    return time.perf_counter() * 1000.0


def load_tokenizer(d: Path):
    vocab = json.loads((d / "vocab.json").read_text())
    tokens = [""] * len(vocab)
    for k, v in vocab.items():
        tokens[v] = k
    merges = [line.rstrip("\n") for line in (d / "merges.txt").read_text().splitlines()]
    types = json.loads((d / "token_type.json").read_text())
    cfg_path = d / "tokenizer.json"
    pre = "qwen35"
    if cfg_path.exists():
        try:
            pre = json.loads(cfg_path.read_text()).get("pre") or pre
        except Exception:
            pass
    t0 = now_ms()
    tok = Tokenizer(tokens, merges, types, pre=pre)
    load_ms = now_ms() - t0
    return tok, load_ms


def repo_text(target_chars: int) -> str:
    parts = []
    for pat in ("docs/*.md", "terminal/serve/*.py", "terminal/strata_control/*.py",
                "terminal/tools/*.py", "benchmarks/**/*.py"):
        for f in sorted(REPO.glob(pat)):
            if f.is_file():
                try:
                    parts.append(f.read_text(errors="replace"))
                except OSError:
                    pass
    text = "\n".join(parts)
    if not text:
        text = "the quick brown fox jumps over the lazy dog. " * 10000
    return (text * (target_chars // max(1, len(text)) + 1))[:target_chars]


def chat_text(body: str, turns: int, ims: str, ime: str, tail: str = "") -> str:
    """A qwen-style multi-turn chat with real special-token boundaries."""
    chunk = max(200, len(body) // turns)
    out = []
    for i in range(turns):
        seg = body[i * chunk:(i + 1) * chunk]
        out.append(f"{ims}user\n{seg}{ime}\n{ims}assistant\nThe answer is segment {i}.{ime}\n")
    out.append(f"{ims}user\n{tail}")
    return "".join(out)


def bench_tokenizer(tok, body: str):
    rows = []
    for chars in (10_000, 100_000, 420_000):
        text = body[:chars]
        t0 = now_ms()
        ids = tok.encode(text)
        cold = now_ms() - t0
        t0 = now_ms()
        tok.encode(text)
        warm = now_ms() - t0
        rows.append({
            "case": f"encode {chars//1000}k chars (~{len(ids)//1000}k tok)",
            "cold_ms": round(cold, 2),
            "warm_ms": round(warm, 2),
            "cold_tok_s": round(len(ids) / (cold / 1000)),
        })
    cjk = ("你好世界，这是一个用于测试中文分词速度的句子。" * 9000)[:200_000]
    t0 = now_ms()
    cids = tok.encode(cjk)
    cjk_ms = now_ms() - t0
    rows.append({
        "case": f"CJK 200k chars (~{len(cids)//1000}k tok)",
        "cold_ms": round(cjk_ms, 2), "warm_ms": round(cjk_ms, 2),
        "cold_tok_s": round(len(cids) / (cjk_ms / 1000)),
    })
    return rows


def bench_prompt_encoder(tok, body: str):
    ims = "<|im_start|>" if "<|im_start|>" in tok.ids else next(
        (t for t in tok.special_tokens if "im_start" in t), "<|im_start|>")
    ime = "<|im_end|>" if "<|im_end|>" in tok.ids else next(
        (t for t in tok.special_tokens if "im_end" in t), "<|im_end|>")
    chat1 = chat_text(body, 40, ims, ime, tail="Summarize the above.")
    chat2 = chat_text(body, 40, ims, ime, tail="Summarize the above in one sentence.")
    pe = PromptEncoder(tok)

    t0 = now_ms()
    ids1 = pe.encode(chat1)
    first_ms = now_ms() - t0

    t0 = now_ms()
    ids2 = pe.encode(chat2)
    reuse_ms = now_ms() - t0

    t0 = now_ms()
    fresh = tok.encode(chat2, parse_special=True)
    fresh_ms = now_ms() - t0

    same = ids2 == fresh
    return {
        "chat_chars": len(chat2),
        "chat_tokens": len(fresh),
        "first_encode_ms": round(first_ms, 2),
        "prefix_reuse_ms": round(reuse_ms, 2),
        "fresh_encode_ms": round(fresh_ms, 2),
        "reuse_speedup_x": round(fresh_ms / max(reuse_ms, 1e-6), 1),
        "reused_chars": pe.last_reused,
        "ids_match_fresh": same,
    }


def bench_protocol_and_sse():
    # Engine line protocol: `T <id>` per generated token, plus status lines.
    n = 200_000
    lines = [f"T {1000 + (i % 50000)}\n" for i in range(n)]
    t0 = now_ms()
    count = 0
    for line in lines:
        if line.startswith("T "):
            count += int(line[2:])
    parse_ms = now_ms() - t0

    chunk = {"id": "chatcmpl-x", "object": "chat.completion.chunk",
             "choices": [{"index": 0, "delta": {"content": "hello"}, "finish_reason": None}]}
    t0 = now_ms()
    frames = 0
    for _ in range(n):
        _ = "data: " + json.dumps(chunk, separators=(",", ":")) + "\n\n"
        frames += 1
    sse_ms = now_ms() - t0
    return {
        "protocol_lines": n,
        "protocol_parse_ms": round(parse_ms, 2),
        "protocol_ns_per_line": round(parse_ms * 1e6 / n, 1),
        "sse_frames": n,
        "sse_ms": round(sse_ms, 2),
        "sse_ns_per_frame": round(sse_ms * 1e6 / n, 1),
        "checksum": count & 0xFFFFFFFF,
    }


def bench_prefix(body: str):
    a = body[:400_000]
    b = a[:360_000] + "CHANGED TAIL " + a[360_100:]
    t0 = now_ms()
    for _ in range(20):
        n = common_prefix_len(a, b)
    ms = (now_ms() - t0) / 20
    return {"chars": len(a), "common_prefix": n, "ms_per_call": round(ms, 3)}


def main() -> int:
    ap = argparse.ArgumentParser()
    default_dir = Path.home() / "Documents/Strata/packs/q2_0/tokenizer"
    ap.add_argument("--tokenizer-dir", type=Path, default=default_dir)
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args()

    result: dict = {"tokenizer_dir": str(args.tokenizer_dir), "python": sys.version.split()[0]}
    if not (args.tokenizer_dir / "vocab.json").exists():
        result["tokenizer"] = "skipped (no pack tokenizer at %s)" % args.tokenizer_dir
        result["protocol_sse"] = bench_protocol_and_sse()
        print(json.dumps(result, indent=2))
        return 0

    tok, load_ms = load_tokenizer(args.tokenizer_dir)
    body = repo_text(420_000)
    result["tokenizer_load_ms"] = round(load_ms, 2)
    result["encode"] = bench_tokenizer(tok, body)
    result["prompt_encoder"] = bench_prompt_encoder(tok, body)
    result["protocol_sse"] = bench_protocol_and_sse()
    result["prefix_scan"] = bench_prefix(body)

    # Correctness gate: prefix reuse must produce exactly the full-encode ids.
    if not result["prompt_encoder"]["ids_match_fresh"]:
        print("FAIL: PromptEncoder reused prefix produced different ids", file=sys.stderr)
        return 1

    if args.json:
        print(json.dumps(result, indent=2))
        return 0

    print("# Python hot-path benchmark (no engine, no model weights)\n")
    print("Python", result["python"], "| tokenizer load", result["tokenizer_load_ms"], "ms\n")
    print("## Tokenizer")
    print("| case | cold ms | warm ms | cold tok/s |")
    print("|---|---:|---:|---:|")
    for r in result["encode"]:
        print(f"| {r['case']} | {r['cold_ms']} | {r['warm_ms']} | {r['cold_tok_s']:,} |")
    pe = result["prompt_encoder"]
    print("\n## Prompt prefix reuse (resent chat)")
    print(f"- chat: {pe['chat_chars']:,} chars / {pe['chat_tokens']:,} tokens")
    print(f"- first encode {pe['first_encode_ms']} ms; reused-prefix encode {pe['prefix_reuse_ms']} ms; "
          f"full re-encode {pe['fresh_encode_ms']} ms")
    print(f"- reuse speedup {pe['reuse_speedup_x']}x; reused {pe['reused_chars']:,} chars; "
          f"ids identical to full encode: **{pe['ids_match_fresh']}**")
    ps = result["protocol_sse"]
    print("\n## Per-token server work")
    print(f"- engine line parse: {ps['protocol_ns_per_line']} ns/line "
          f"({ps['protocol_parse_ms']} ms / {ps['protocol_lines']:,} lines)")
    print(f"- SSE JSON frame: {ps['sse_ns_per_frame']} ns/frame")
    px = result["prefix_scan"]
    print(f"\n## Long-prefix scan: {px['ms_per_call']} ms for {px['chars']:,} chars "
          f"(common {px['common_prefix']:,})")
    print("\n```json")
    print(json.dumps(result, indent=2))
    print("```")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
