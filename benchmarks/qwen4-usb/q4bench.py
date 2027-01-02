#!/usr/bin/env python3
"""Minimal Qwen4 `strata --serve` benchmark driver (no model downloads).

Runs one prompt + a few generated tokens against a locally built Metal engine
using model files on an external drive. Parses READY/PP/T/DONE line protocol.
Designed for short smoke runs; kills the whole process group on exit.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import signal
import subprocess
import sys
import threading
import time
from pathlib import Path

REPO = Path(os.environ.get("STRATA_REPO", Path(__file__).resolve().parents[2]))
sys.path.insert(0, str(REPO / "terminal" / "tools"))

_default_run_dir = Path(os.environ.get(
    "TMPDIR", "/tmp")) / "strata-q4-runs"
RUN_DIR = Path(os.environ.get("Q4_RUN_DIR", _default_run_dir))

PARAGRAPH = (
    "The expert streaming runtime keeps only a small resident window of mixture-of-experts "
    "weights in unified memory and reads the remaining experts from fast storage as each "
    "token is processed. The scheduler groups tokens into prompt chunks, routes every token "
    "to its top-k experts, and overlaps pread traffic with Metal command-buffer execution. "
    "Read-ahead uses the current router logits to predict the experts the next layer will "
    "need, while an LRU arena preserves the hottest experts across windows. "
)


def load_tokenizer(d: Path):
    import strata_tokenizer as ST
    vocab = json.loads((d / "vocab.json").read_text())
    tokens = [""] * len(vocab)
    for k, v in vocab.items():
        tokens[v] = k
    merges = [line.rstrip("\n") for line in (d / "merges.txt").read_text().splitlines()]
    types = json.loads((d / "token_type.json").read_text())
    pre = "qwen35"
    try:
        pre = json.loads((d / "tokenizer.json").read_text()).get("pre") or pre
    except Exception:
        pass
    return ST.Tokenizer(tokens, merges, types, pre=pre)


class Sampler(threading.Thread):
    def __init__(self, pid: int):
        super().__init__(daemon=True)
        self.pid = pid
        self.peak_rss_mb = 0.0
        self.peak_swap_used_mb = 0.0
        self._stop = threading.Event()

    def run(self):
        while not self._stop.wait(2.0):
            try:
                out = subprocess.run(["ps", "-o", "rss=", "-p", str(self.pid)],
                                     capture_output=True, text=True, timeout=5).stdout.strip()
                if out:
                    self.peak_rss_mb = max(self.peak_rss_mb, int(out) / 1024.0)
            except Exception:
                pass
            try:
                sw = subprocess.run(["sysctl", "-n", "vm.swapusage"],
                                    capture_output=True, text=True, timeout=5).stdout
                m = re.search(r"used = ([\d.]+)M", sw)
                if m:
                    self.peak_swap_used_mb = max(self.peak_swap_used_mb, float(m.group(1)))
            except Exception:
                pass

    def stop(self):
        self._stop.set()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--engine", required=True)
    ap.add_argument("--pack", required=True)
    ap.add_argument("--model", required=True)
    ap.add_argument("--ple", required=True)
    ap.add_argument("--profile", required=True)
    ap.add_argument("--tag", default="q4-run")
    ap.add_argument("--max-context", type=int, default=8192)
    ap.add_argument("--prompt-tokens", type=int, default=256)
    ap.add_argument("--max-new", type=int, default=16)
    ap.add_argument("--spec", type=int, default=2)
    ap.add_argument("--env", action="append", default=[])
    ap.add_argument("--ready-timeout", type=float, default=1800)
    ap.add_argument("--run-timeout", type=float, default=3600)
    args = ap.parse_args()

    RUN_DIR.mkdir(parents=True, exist_ok=True)
    log_path = RUN_DIR / f"{args.tag}.log"
    json_path = RUN_DIR / f"{args.tag}.json"

    tok = load_tokenizer(Path(args.pack) / "tokenizer")
    text = PARAGRAPH * (args.prompt_tokens // 90 + 4)
    ids = tok.encode(text)[: args.prompt_tokens]
    if len(ids) < args.prompt_tokens:
        ids = (ids * ((args.prompt_tokens // max(1, len(ids))) + 1))[: args.prompt_tokens]

    env = os.environ.copy()
    env.setdefault("STRATA_METAL_STREAM", "1")
    env.setdefault("STRATA_FORK_SKIP_HOST_DENSE", "1")
    env.setdefault("STRATA_FORK_SKIP_HOST_HEAD", "1")
    env.setdefault("STRATA_METAL_PREFETCH", "6")
    env.setdefault("STRATA_METAL_PREFETCH2", "0")
    env.setdefault("STRATA_METAL_CLASS_WASTE", "0.15")
    env.setdefault("STRATA_METAL_IO_THREADS", "4")
    env.setdefault("STRATA_METAL_CONTIG", "1")
    for kv in args.env:
        k, _, v = kv.partition("=")
        env[k] = v

    cmd = [
        args.engine, "--serve",
        "--pack", args.pack,
        "--native", args.model,
        "--ple-gguf", args.ple,
        "--expert-profile", args.profile,
        "--max-context", str(args.max_context),
        "--mmap-experts",
        "--spec", str(args.spec),
        "--expert-cache", "64",
        "--prefill", "auto",
    ]

    result = {
        "tag": args.tag, "cmd": cmd, "env_overrides": args.env,
        "prompt_tokens_sent": len(ids), "started_at": time.strftime("%Y-%m-%d %H:%M:%S"),
    }
    print(f"[q4bench] {args.tag}: starting engine, log {log_path}", flush=True)
    logf = open(log_path, "w", encoding="utf-8", errors="replace")
    p = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                         stderr=subprocess.STDOUT, env=env,
                         start_new_session=True, text=True, bufsize=1)
    sampler = Sampler(p.pid)
    sampler.start()
    t0 = time.perf_counter()
    ready = False
    pp_lines = []
    token_lines = 0
    done_fields = None
    done_kv = {}
    err_lines = []
    try:
        deadline = time.time() + args.ready_timeout
        while time.time() < deadline:
            line = p.stdout.readline()
            if not line:
                if p.poll() is not None:
                    raise RuntimeError(f"engine exited before READY (code {p.returncode}); see {log_path}")
                continue
            line = line.rstrip("\n")
            logf.write(line + "\n"); logf.flush()
            if line.startswith("READY"):
                ready = True
                result["ready_s"] = round(time.perf_counter() - t0, 2)
                print(f"[q4bench] READY in {result['ready_s']}s", flush=True)
                break
            if line.startswith("ERR"):
                err_lines.append(line)
        if not ready:
            raise RuntimeError("timed out waiting for READY")

        gen = f"GEN {args.max_new} {','.join(map(str, ids))}\n"
        p.stdin.write(gen); p.stdin.flush()
        result["gen_sent_at_s"] = round(time.perf_counter() - t0, 2)

        deadline = time.time() + args.run_timeout
        while time.time() < deadline:
            line = p.stdout.readline()
            if not line:
                if p.poll() is not None:
                    result["engine_exited"] = p.returncode
                    break
                continue
            line = line.rstrip("\n")
            logf.write(line + "\n"); logf.flush()
            if line.startswith("PP "):
                pp_lines.append(line)
            elif line.startswith("T "):
                token_lines += 1
            elif line.startswith("ERR"):
                err_lines.append(line)
            elif line.startswith("DONE"):
                parts = line.split()
                vals = parts[1:]
                keys = ["generated", "prompt_tokens", "prompt_ms", "decode_ms", "finish",
                        "draft_acc", "draft_off", "reused", "hits", "lookups", "ram",
                        "fileblobs", "filemb", "prompt_read", "offloaded"]
                for i, k in enumerate(keys):
                    if i < len(vals):
                        try:
                            done_kv[k] = float(vals[i]) if "." in vals[i] else int(vals[i])
                        except ValueError:
                            done_kv[k] = vals[i]
                for kv in vals[len(keys):]:
                    if "=" in kv:
                        k, _, v = kv.partition("=")
                        try:
                            done_kv[k] = float(v) if "." in v else int(v)
                        except ValueError:
                            done_kv[k] = v
                done_fields = line
                break
        result["elapsed_s"] = round(time.perf_counter() - t0, 2)
        result["pp_lines"] = pp_lines
        result["token_lines"] = token_lines
        result["done"] = done_kv
        result["done_line"] = done_fields
        result["err_lines"] = err_lines[-10:]
    finally:
        try:
            if p.stdin and not p.stdin.closed:
                p.stdin.write("QUIT\n"); p.stdin.flush()
        except Exception:
            pass
        try:
            p.wait(timeout=15)
        except Exception:
            try:
                os.killpg(os.getpgid(p.pid), signal.SIGTERM)
                p.wait(timeout=8)
            except Exception:
                try:
                    os.killpg(os.getpgid(p.pid), signal.SIGKILL)
                except Exception:
                    pass
        sampler.stop()
        sampler.join(timeout=3)
        logf.close()

    result["peak_engine_rss_mb"] = round(sampler.peak_rss_mb, 1)
    result["peak_swap_used_mb"] = round(sampler.peak_swap_used_mb, 1)
    if done_kv.get("prompt_ms"):
        result["prompt_tok_s"] = round(done_kv.get("prompt_tokens", 0) / (done_kv["prompt_ms"] / 1000.0), 2)
    if done_kv.get("decode_ms") and done_kv.get("generated"):
        result["decode_tok_s"] = round(done_kv["generated"] / (done_kv["decode_ms"] / 1000.0), 2)
    json_path.write_text(json.dumps(result, indent=2))
    print(json.dumps({k: result.get(k) for k in
                      ("tag", "ready_s", "prompt_tok_s", "decode_tok_s", "token_lines",
                       "peak_engine_rss_mb", "peak_swap_used_mb", "err_lines")}, indent=2))
    print(f"[q4bench] wrote {json_path}", flush=True)


if __name__ == "__main__":
    main()
