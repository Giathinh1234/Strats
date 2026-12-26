// Benchmark workloads for the Blood vs Rust vs C++ vs Swift vs Go comparison.
// Run: node js/main.mjs <sampler|matvec|sort> [iterations]
const LCG_A = 6364136223846793005n;
const LCG_C = 1442695040888963407n;
const MASK64 = (1n << 64n) - 1n;

function lcg(s) {
  return (s * LCG_A + LCG_C) & MASK64;
}

// ---------------- sampler ----------------
const V = 151936;
const K = 40;
const TOP_P = Math.fround(0.95);
const MIN_P = Math.fround(0.05);
const TEMP = Math.fround(0.7);

function better(x, id, y, jid) {
  return x > y || (x === y && id < jid);
}

function sampleOnce(logits, state) {
  const kv = new Float32Array(K);
  const ki = new Int32Array(K);
  let klen = 0;
  for (let id = 0; id < V; ++id) {
    const x = logits[id];
    if (klen < K) {
      let pos = klen++;
      kv[pos] = x;
      ki[pos] = id;
      while (pos > 0 && better(kv[pos], ki[pos], kv[pos - 1], ki[pos - 1])) {
        const tv = kv[pos]; kv[pos] = kv[pos - 1]; kv[pos - 1] = tv;
        const ti = ki[pos]; ki[pos] = ki[pos - 1]; ki[pos - 1] = ti;
        --pos;
      }
    } else if (better(x, id, kv[K - 1], ki[K - 1])) {
      kv[K - 1] = x;
      ki[K - 1] = id;
      let pos = K - 1;
      while (pos > 0 && better(kv[pos], ki[pos], kv[pos - 1], ki[pos - 1])) {
        const tv = kv[pos]; kv[pos] = kv[pos - 1]; kv[pos - 1] = tv;
        const ti = ki[pos]; ki[pos] = ki[pos - 1]; ki[pos - 1] = ti;
        --pos;
      }
    }
  }
  let keep = klen;
  if (TOP_P < 1.0) {
    const mx = kv[0];
    let sum = 0.0;
    for (let i = 0; i < keep; ++i) sum += Math.exp(kv[i] - mx);
    let cum = 0.0;
    let cut = keep;
    for (let i = 0; i < keep; ++i) {
      cum += Math.exp(kv[i] - mx) / sum;
      if (cum >= TOP_P) { cut = i + 1; break; }
    }
    keep = cut;
  }
  if (MIN_P > 0.0) {
    const thresh = Math.fround(kv[0] + Math.fround(Math.log(MIN_P)));
    let cut = keep;
    for (let i = 0; i < keep; ++i) {
      if (kv[i] < thresh) { cut = i; break; }
    }
    keep = cut;
  }
  const mx = kv[0];
  const invT = 1.0 / TEMP;
  const p = new Float64Array(K);
  let sum = 0.0;
  for (let i = 0; i < keep; ++i) {
    p[i] = Math.exp((kv[i] - mx) * invT);
    sum += p[i];
  }
  for (let i = 0; i < keep; ++i) p[i] /= sum;
  state = lcg(state);
  const u = Number(state >> 11n) * (1.0 / 9007199254740992.0);
  let cum = 0.0;
  let pick = ki[keep - 1];
  for (let i = 0; i < keep; ++i) {
    cum += p[i];
    if (u < cum) { pick = ki[i]; break; }
  }
  return { pick, keep, state };
}

function runSampler(iterations) {
  const logits = new Float32Array(V);
  let s = 123456789n;
  for (let i = 0; i < V; ++i) {
    s = lcg(s);
    const raw = Number((s >> 52n) & 0xFFFn) - 2048;
    logits[i] = Math.fround(raw * Math.fround(0.01));
  }
  let state = s;
  sampleOnce(logits, state);
  let tokenSum = 0n;
  let keptSum = 0n;
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < iterations; ++i) {
    const r = sampleOnce(logits, state);
    state = r.state;
    tokenSum = (tokenSum + BigInt(r.pick)) & MASK64;
    keptSum = (keptSum + BigInt(r.keep)) & MASK64;
  }
  const dt = Number(process.hrtime.bigint() - t0) / iterations;
  console.log(`workload=sampler ns_per_iter=${dt.toFixed(3)} checksum=${tokenSum} kept=${keptSum}`);
}

// ---------------- matvec ----------------
const MV_N = 2048;

function runMatvec(iterations) {
  const m = new Int8Array(MV_N * MV_N);
  const x = new Int8Array(MV_N);
  let s = 777777777n;
  for (let i = 0; i < m.length; ++i) {
    s = lcg(s);
    m[i] = Number((s >> 56n) & 0xFFn) - 128;
  }
  for (let i = 0; i < MV_N; ++i) {
    s = lcg(s);
    x[i] = Number((s >> 56n) & 0xFFn) - 128;
  }
  const out = new Int32Array(MV_N);
  const one = () => {
    let total = 0;
    for (let r = 0; r < MV_N; ++r) {
      const base = r * MV_N;
      let acc = 0;
      for (let c = 0; c < MV_N; ++c) {
        acc = (acc + m[base + c] * x[c]) | 0;
      }
      out[r] = acc;
      total += acc;
    }
    return BigInt(total);
  };
  one();
  let checksum = 0n;
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < iterations; ++i) {
    checksum = (checksum + one()) & MASK64;
  }
  const dt = Number(process.hrtime.bigint() - t0) / iterations;
  console.log(`workload=matvec ns_per_iter=${dt.toFixed(3)} checksum=${checksum}`);
}

// ---------------- sort ----------------
const SORT_N = 500000;

function runSort(iterations) {
  const base = new Float64Array(SORT_N);
  let s = 42424242n;
  for (let i = 0; i < SORT_N; ++i) {
    s = lcg(s);
    base[i] = Number(s >> 11n);
  }
  const cmp = (a, b) => a - b;
  const one = () => {
    const work = base.slice();
    work.sort(cmp);
    return BigInt(work[0]) + BigInt(work[SORT_N >> 1]) + BigInt(work[SORT_N - 1]);
  };
  one();
  let checksum = 0n;
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < iterations; ++i) {
    checksum = (checksum + one()) & MASK64;
  }
  const dt = Number(process.hrtime.bigint() - t0) / iterations;
  console.log(`workload=sort ns_per_iter=${dt.toFixed(3)} checksum=${checksum}`);
}

const args = process.argv.slice(2);
if (args.length < 1) {
  console.error('usage: bench <sampler|matvec|sort> [iterations]');
  process.exit(2);
}
const parsed = args.length > 1 ? Number.parseInt(args[1], 10) : 0;
const iterations = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
if (args[0] === 'sampler') runSampler(iterations || 300);
else if (args[0] === 'matvec') runMatvec(iterations || 200);
else if (args[0] === 'sort') runSort(iterations || 8);
else { console.error(`unknown workload: ${args[0]}`); process.exit(2); }
