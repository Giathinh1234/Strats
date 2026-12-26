// Benchmark workloads for the Blood vs Rust vs C++ vs Swift vs Go comparison.
// Build: rustc -C opt-level=3 -C target-cpu=native -C overflow-checks=yes main.rs -o bench
use std::time::Instant;

const LCG_A: u64 = 6364136223846793005;
const LCG_C: u64 = 1442695040888963407;

#[inline]
fn lcg(s: u64) -> u64 {
    s.wrapping_mul(LCG_A).wrapping_add(LCG_C)
}

fn ns_per_iter<F: FnMut()>(iterations: u64, mut f: F) -> f64 {
    let t0 = Instant::now();
    for _ in 0..iterations {
        f();
    }
    let ns = t0.elapsed().as_nanos() as f64;
    ns / iterations as f64
}

// ---------------- sampler ----------------
const V: usize = 151936;
const K: usize = 40;
const TOP_P: f32 = 0.95;
const MIN_P: f32 = 0.05;
const TEMP: f32 = 0.7;

#[inline]
fn better(x: f32, id: usize, y: f32, jid: usize) -> bool {
    x > y || (x == y && id < jid)
}

fn sample_once(logits: &[f32], state: &mut u64) -> u32 {
    let mut kv = [0.0f32; K];
    let mut ki = [0usize; K];
    let mut klen = 0usize;
    for id in 0..V {
        let x = logits[id];
        if klen < K {
            let mut pos = klen;
            klen += 1;
            kv[pos] = x;
            ki[pos] = id;
            while pos > 0 && better(kv[pos], ki[pos], kv[pos - 1], ki[pos - 1]) {
                kv.swap(pos, pos - 1);
                ki.swap(pos, pos - 1);
                pos -= 1;
            }
        } else if better(x, id, kv[K - 1], ki[K - 1]) {
            kv[K - 1] = x;
            ki[K - 1] = id;
            let mut pos = K - 1;
            while pos > 0 && better(kv[pos], ki[pos], kv[pos - 1], ki[pos - 1]) {
                kv.swap(pos, pos - 1);
                ki.swap(pos, pos - 1);
                pos -= 1;
            }
        }
    }
    let mut keep = klen;
    if TOP_P < 1.0 {
        let mx = kv[0] as f64;
        let mut sum = 0.0f64;
        for i in 0..keep {
            sum += ((kv[i] as f64) - mx).exp();
        }
        let mut cum = 0.0f64;
        let mut cut = keep;
        for i in 0..keep {
            cum += ((kv[i] as f64) - mx).exp() / sum;
            if cum >= TOP_P as f64 {
                cut = i + 1;
                break;
            }
        }
        keep = cut;
    }
    if MIN_P > 0.0 {
        let thresh = kv[0] + MIN_P.ln();
        let mut cut = keep;
        for i in 0..keep {
            if kv[i] < thresh {
                cut = i;
                break;
            }
        }
        keep = cut;
    }
    let mx = kv[0] as f64;
    let inv_t = 1.0f64 / TEMP as f64;
    let mut p = [0.0f64; K];
    let mut sum = 0.0f64;
    for i in 0..keep {
        p[i] = (((kv[i] as f64) - mx) * inv_t).exp();
        sum += p[i];
    }
    for i in 0..keep {
        p[i] /= sum;
    }
    *state = lcg(*state);
    let u = (*state >> 11) as f64 * (1.0 / 9007199254740992.0);
    let mut cum = 0.0f64;
    let mut pick = ki[keep - 1] as u32;
    for i in 0..keep {
        cum += p[i];
        if u < cum {
            pick = ki[i] as u32;
            break;
        }
    }
    pick | ((keep as u32) << 24)
}

fn run_sampler(iterations: u64) {
    let mut logits = vec![0.0f32; V];
    let mut s = 123456789u64;
    for i in 0..V {
        s = lcg(s);
        let raw = ((s >> 52) & 0xFFF) as i32 - 2048;
        logits[i] = raw as f32 * 0.01f32;
    }
    let mut state = s;
    let mut warm = state;
    let _ = sample_once(&logits, &mut warm);
    let mut token_sum = 0u64;
    let mut kept_sum = 0u64;
    let ns = ns_per_iter(iterations, || {
        let r = sample_once(&logits, &mut state);
        token_sum = token_sum.wrapping_add((r & 0xFFFFFF) as u64);
        kept_sum = kept_sum.wrapping_add((r >> 24) as u64);
    });
    println!(
        "workload=sampler ns_per_iter={:.3} checksum={} kept={}",
        ns, token_sum, kept_sum
    );
}

// ---------------- matvec ----------------
const MV_N: usize = 2048;

fn run_matvec(iterations: u64) {
    let mut m = vec![0i8; MV_N * MV_N];
    let mut x = vec![0i8; MV_N];
    let mut s = 777777777u64;
    for v in m.iter_mut() {
        s = lcg(s);
        *v = (((s >> 56) & 0xFF) as i32 - 128) as i8;
    }
    for v in x.iter_mut() {
        s = lcg(s);
        *v = (((s >> 56) & 0xFF) as i32 - 128) as i8;
    }
    let mut out = vec![0i32; MV_N];
    let one = |out: &mut [i32]| -> u64 {
        let mut total = 0i64;
        for r in 0..MV_N {
            let row = &m[r * MV_N..(r + 1) * MV_N];
            let mut acc = 0i32;
            for c in 0..MV_N {
                acc += row[c] as i32 * x[c] as i32;
            }
            out[r] = acc;
            total += acc as i64;
        }
        total as u64
    };
    let _ = one(&mut out);
    let mut checksum = 0u64;
    let ns = ns_per_iter(iterations, || {
        checksum = checksum.wrapping_add(one(&mut out));
    });
    println!(
        "workload=matvec ns_per_iter={:.3} checksum={}",
        ns, checksum
    );
}

// ---------------- sort ----------------
const SORT_N: usize = 500000;

fn run_sort(iterations: u64) {
    let mut base = vec![0u64; SORT_N];
    let mut s = 42424242u64;
    for v in base.iter_mut() {
        s = lcg(s);
        *v = s >> 11;
    }
    let mut work = vec![0u64; SORT_N];
    let one = |work: &mut Vec<u64>, checksum: bool| -> u64 {
        work.copy_from_slice(&base);
        work.sort_unstable();
        if checksum {
            work[0].wrapping_add(work[SORT_N / 2]).wrapping_add(work[SORT_N - 1])
        } else {
            0
        }
    };
    let _ = one(&mut work, false);
    let mut checksum = 0u64;
    let ns = ns_per_iter(iterations, || {
        checksum = checksum.wrapping_add(one(&mut work, true));
    });
    println!("workload=sort ns_per_iter={:.3} checksum={}", ns, checksum);
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.len() < 2 {
        eprintln!("usage: bench <sampler|matvec|sort> [iterations]");
        std::process::exit(2);
    }
    let iterations: u64 = args.get(2).and_then(|s| s.parse().ok()).unwrap_or(0);
    match args[1].as_str() {
        "sampler" => run_sampler(if iterations == 0 { 300 } else { iterations }),
        "matvec" => run_matvec(if iterations == 0 { 200 } else { iterations }),
        "sort" => run_sort(if iterations == 0 { 8 } else { iterations }),
        other => {
            eprintln!("unknown workload: {other}");
            std::process::exit(2);
        }
    }
}
