// Benchmark workloads for the Blood vs Rust vs C++ vs Swift vs Go comparison.
// Build: swiftc -O -whole-module-optimization main.swift -o bench
import Dispatch
import Foundation

let LCG_A: UInt64 = 6364136223846793005
let LCG_C: UInt64 = 1442695040888963407

@inline(__always)
func lcg(_ s: UInt64) -> UInt64 {
    return s &* LCG_A &+ LCG_C
}

func nowNs() -> UInt64 {
    return DispatchTime.now().uptimeNanoseconds
}

// ---------------- sampler ----------------
let V = 151936
let K = 40
let TOP_P: Float = 0.95
let MIN_P: Float = 0.05
let TEMP: Float = 0.7

@inline(__always)
func better(_ x: Float, _ id: Int, _ y: Float, _ jid: Int) -> Bool {
    return x > y || (x == y && id < jid)
}

func sampleOnce(_ logits: [Float], _ state: inout UInt64) -> UInt32 {
    var kv = [Float](repeating: 0, count: K)
    var ki = [Int](repeating: 0, count: K)
    var klen = 0
    for id in 0..<V {
        let x = logits[id]
        if klen < K {
            var pos = klen
            klen += 1
            kv[pos] = x
            ki[pos] = id
            while pos > 0 && better(kv[pos], ki[pos], kv[pos - 1], ki[pos - 1]) {
                kv.swapAt(pos, pos - 1)
                ki.swapAt(pos, pos - 1)
                pos -= 1
            }
        } else if better(x, id, kv[K - 1], ki[K - 1]) {
            kv[K - 1] = x
            ki[K - 1] = id
            var pos = K - 1
            while pos > 0 && better(kv[pos], ki[pos], kv[pos - 1], ki[pos - 1]) {
                kv.swapAt(pos, pos - 1)
                ki.swapAt(pos, pos - 1)
                pos -= 1
            }
        }
    }
    var keep = klen
    if TOP_P < 1.0 {
        let mx = Double(kv[0])
        var sum = 0.0
        for i in 0..<keep {
            sum += exp(Double(kv[i]) - mx)
        }
        var cum = 0.0
        var cut = keep
        for i in 0..<keep {
            cum += exp(Double(kv[i]) - mx) / sum
            if cum >= Double(TOP_P) {
                cut = i + 1
                break
            }
        }
        keep = cut
    }
    if MIN_P > 0.0 {
        let thresh = kv[0] + log(MIN_P)
        var cut = keep
        for i in 0..<keep {
            if kv[i] < thresh {
                cut = i
                break
            }
        }
        keep = cut
    }
    let mx = Double(kv[0])
    let invT = 1.0 / Double(TEMP)
    var p = [Double](repeating: 0, count: K)
    var sum = 0.0
    for i in 0..<keep {
        p[i] = exp((Double(kv[i]) - mx) * invT)
        sum += p[i]
    }
    for i in 0..<keep {
        p[i] /= sum
    }
    state = lcg(state)
    let u = Double(state >> 11) * (1.0 / 9007199254740992.0)
    var cum = 0.0
    var pick = UInt32(ki[keep - 1])
    for i in 0..<keep {
        cum += p[i]
        if u < cum {
            pick = UInt32(ki[i])
            break
        }
    }
    return pick | (UInt32(keep) << 24)
}

func runSampler(_ iterations: UInt64) {
    var logits = [Float](repeating: 0, count: V)
    var s: UInt64 = 123456789
    for i in 0..<V {
        s = lcg(s)
        let raw = Int((s >> 52) & 0xFFF) - 2048
        logits[i] = Float(raw) * 0.01
    }
    var state = s
    var warm = state
    _ = sampleOnce(logits, &warm)
    var tokenSum: UInt64 = 0
    var keptSum: UInt64 = 0
    let t0 = nowNs()
    for _ in 0..<iterations {
        let r = sampleOnce(logits, &state)
        tokenSum = tokenSum &+ UInt64(r & 0xFFFFFF)
        keptSum = keptSum &+ UInt64(r >> 24)
    }
    let elapsed = Double(nowNs() - t0) / Double(iterations)
    print(String(format: "workload=sampler ns_per_iter=%.3f checksum=%llu kept=%llu",
                 elapsed, tokenSum, keptSum))
}

// ---------------- matvec ----------------
let MV_N = 2048

func runMatvec(_ iterations: UInt64) {
    var m = [Int8](repeating: 0, count: MV_N * MV_N)
    var x = [Int8](repeating: 0, count: MV_N)
    var s: UInt64 = 777777777
    for i in 0..<m.count {
        s = lcg(s)
        m[i] = Int8(Int((s >> 56) & 0xFF) - 128)
    }
    for i in 0..<MV_N {
        s = lcg(s)
        x[i] = Int8(Int((s >> 56) & 0xFF) - 128)
    }
    var out = [Int32](repeating: 0, count: MV_N)
    func one() -> UInt64 {
        var total: Int64 = 0
        m.withUnsafeBufferPointer { mp in
            x.withUnsafeBufferPointer { xp in
                out.withUnsafeMutableBufferPointer { op in
                    for r in 0..<MV_N {
                        let base = r * MV_N
                        var acc: Int32 = 0
                        for c in 0..<MV_N {
                            acc &+= Int32(mp[base + c]) &* Int32(xp[c])
                        }
                        op[r] = acc
                        total &+= Int64(acc)
                    }
                }
            }
        }
        return UInt64(bitPattern: total)
    }
    _ = one()
    var checksum: UInt64 = 0
    let t0 = nowNs()
    for _ in 0..<iterations {
        checksum = checksum &+ one()
    }
    let elapsed = Double(nowNs() - t0) / Double(iterations)
    print(String(format: "workload=matvec ns_per_iter=%.3f checksum=%llu", elapsed, checksum))
}

// ---------------- sort ----------------
let SORT_N = 500000

func runSort(_ iterations: UInt64) {
    var base = [UInt64](repeating: 0, count: SORT_N)
    var s: UInt64 = 42424242
    for i in 0..<SORT_N {
        s = lcg(s)
        base[i] = s >> 11
    }
    var work = [UInt64](repeating: 0, count: SORT_N)
    func one(_ checksum: Bool) -> UInt64 {
        work = base
        work.sort()
        if checksum {
            return work[0] &+ work[SORT_N / 2] &+ work[SORT_N - 1]
        }
        return 0
    }
    _ = one(false)
    var checksum: UInt64 = 0
    let t0 = nowNs()
    for _ in 0..<iterations {
        checksum = checksum &+ one(true)
    }
    let elapsed = Double(nowNs() - t0) / Double(iterations)
    print(String(format: "workload=sort ns_per_iter=%.3f checksum=%llu", elapsed, checksum))
}

let args = CommandLine.arguments
if args.count < 2 {
    FileHandle.standardError.write("usage: bench <sampler|matvec|sort> [iterations]\n".data(using: .utf8)!)
    exit(2)
}
let w = args[1]
let iterations = args.count > 2 ? (UInt64(args[2]) ?? 0) : 0
switch w {
case "sampler": runSampler(iterations == 0 ? 300 : iterations)
case "matvec": runMatvec(iterations == 0 ? 200 : iterations)
case "sort": runSort(iterations == 0 ? 8 : iterations)
default:
    FileHandle.standardError.write("unknown workload: \(w)\n".data(using: .utf8)!)
    exit(2)
}
