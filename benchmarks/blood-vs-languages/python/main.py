# Benchmark workloads for the Blood vs Rust vs C++ vs Swift vs Go comparison.
# Run: python3 python/main.py <sampler|matvec|sort> [iterations]
import math
import struct
import sys
import time
from array import array

LCG_A = 6364136223846793005
LCG_C = 1442695040888963407
MASK64 = (1 << 64) - 1


def lcg(s):
    return (s * LCG_A + LCG_C) & MASK64


def f32(x):
    return struct.unpack("<f", struct.pack("<f", x))[0]


# ---------------- sampler ----------------
V = 151936
K = 40
TOP_P = f32(0.95)
MIN_P = f32(0.05)
TEMP = f32(0.7)


def better(x, i, y, j):
    return x > y or (x == y and i < j)


def sample_once(logits, state):
    kv = array("f", [0.0] * K)
    ki = [0] * K
    klen = 0
    for idx in range(V):
        x = logits[idx]
        if klen < K:
            pos = klen
            klen += 1
            kv[pos] = x
            ki[pos] = idx
            while pos > 0 and better(kv[pos], ki[pos], kv[pos - 1], ki[pos - 1]):
                kv[pos], kv[pos - 1] = kv[pos - 1], kv[pos]
                ki[pos], ki[pos - 1] = ki[pos - 1], ki[pos]
                pos -= 1
        elif better(x, idx, kv[K - 1], ki[K - 1]):
            kv[K - 1] = x
            ki[K - 1] = idx
            pos = K - 1
            while pos > 0 and better(kv[pos], ki[pos], kv[pos - 1], ki[pos - 1]):
                kv[pos], kv[pos - 1] = kv[pos - 1], kv[pos]
                ki[pos], ki[pos - 1] = ki[pos - 1], ki[pos]
                pos -= 1
    keep = klen
    if TOP_P < 1.0:
        mx = float(kv[0])
        exps = [math.exp(float(kv[i]) - mx) for i in range(keep)]
        total = sum(exps)
        cum = 0.0
        cut = keep
        for i in range(keep):
            cum += exps[i] / total
            if cum >= TOP_P:
                cut = i + 1
                break
        keep = cut
    if MIN_P > 0.0:
        thresh = f32(float(kv[0]) + f32(math.log(MIN_P)))
        cut = keep
        for i in range(keep):
            if kv[i] < thresh:
                cut = i
                break
        keep = cut
    mx = float(kv[0])
    inv_t = 1.0 / float(TEMP)
    p = [math.exp((float(kv[i]) - mx) * inv_t) for i in range(keep)]
    total = sum(p)
    p = [v / total for v in p]
    state = lcg(state)
    u = (state >> 11) * (1.0 / 9007199254740992.0)
    cum = 0.0
    pick = ki[keep - 1]
    for i in range(keep):
        cum += p[i]
        if u < cum:
            pick = ki[i]
            break
    return pick, keep, state


def run_sampler(iterations):
    logits = array("f")
    s = 123456789
    for _ in range(V):
        s = lcg(s)
        raw = ((s >> 52) & 0xFFF) - 2048
        logits.append(f32(raw * f32(0.01)))
    state = s
    sample_once(logits, state)
    token_sum = 0
    kept_sum = 0
    t0 = time.perf_counter_ns()
    for _ in range(iterations):
        pick, keep, state = sample_once(logits, state)
        token_sum = (token_sum + pick) & MASK64
        kept_sum = (kept_sum + keep) & MASK64
    t1 = time.perf_counter_ns()
    ns = (t1 - t0) / iterations
    print(f"workload=sampler ns_per_iter={ns:.3f} checksum={token_sum} kept={kept_sum}")


# ---------------- matvec ----------------
MV_N = 2048


def run_matvec(iterations):
    count = MV_N * MV_N
    table = [i - 128 for i in range(256)]
    m = []
    x = []
    s = 777777777
    append = m.append
    for _ in range(count):
        s = lcg(s)
        append(table[(s >> 56) & 0xFF])
    append_x = x.append
    for _ in range(MV_N):
        s = lcg(s)
        append_x(table[(s >> 56) & 0xFF])
    out = [0] * MV_N

    def one():
        total = 0
        rng = range(MV_N)
        for r in rng:
            row = m[r * MV_N:(r + 1) * MV_N]
            acc = 0
            for a, b in zip(row, x):
                acc += a * b
            out[r] = acc
            total += acc
        return total

    one()
    checksum = 0
    t0 = time.perf_counter_ns()
    for _ in range(iterations):
        checksum = (checksum + one()) & MASK64
    t1 = time.perf_counter_ns()
    ns = (t1 - t0) / iterations
    print(f"workload=matvec ns_per_iter={ns:.3f} checksum={checksum}")


# ---------------- sort ----------------
SORT_N = 500000


def run_sort(iterations):
    base = []
    append = base.append
    s = 42424242
    for _ in range(SORT_N):
        s = lcg(s)
        append(s >> 11)
    # Explicit warmup, then timed loop on a fresh copy each iteration.
    work = base.copy()
    work.sort()
    checksum = 0
    mid = SORT_N // 2
    t0 = time.perf_counter_ns()
    for _ in range(iterations):
        work = base.copy()
        work.sort()
        checksum = (checksum + work[0] + work[mid] + work[SORT_N - 1]) & MASK64
    t1 = time.perf_counter_ns()
    ns = (t1 - t0) / iterations
    print(f"workload=sort ns_per_iter={ns:.3f} checksum={checksum}")


def main():
    if len(sys.argv) < 2:
        print("usage: bench <sampler|matvec|sort> [iterations]", file=sys.stderr)
        return 2
    w = sys.argv[1]
    try:
        iterations = int(sys.argv[2]) if len(sys.argv) > 2 else 0
    except ValueError:
        iterations = 0
    if iterations <= 0:
        iterations = 0
    if w == "sampler":
        run_sampler(iterations or 300)
    elif w == "matvec":
        run_matvec(iterations or 200)
    elif w == "sort":
        run_sort(iterations or 8)
    else:
        print(f"unknown workload: {w}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
