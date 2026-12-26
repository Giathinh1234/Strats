// Benchmark workloads for the Blood vs Rust vs C++ vs Swift vs Go comparison.
// Build: go build -o bench main.go
package main

import (
	"fmt"
	"math"
	"os"
	"slices"
	"strconv"
	"time"
)

const (
	lcgA uint64 = 6364136223846793005
	lcgC uint64 = 1442695040888963407
)

func lcg(s uint64) uint64 { return s*lcgA + lcgC }

// ---------------- sampler ----------------
const (
	V     = 151936
	K     = 40
	TOP_P = float32(0.95)
	MIN_P = float32(0.05)
	TEMP  = float32(0.7)
)

func better(x float32, id int, y float32, jid int) bool {
	return x > y || (x == y && id < jid)
}

func sampleOnce(logits []float32, state *uint64) uint32 {
	var kv [K]float32
	var ki [K]int
	klen := 0
	for id := 0; id < V; id++ {
		x := logits[id]
		if klen < K {
			pos := klen
			klen++
			kv[pos] = x
			ki[pos] = id
			for pos > 0 && better(kv[pos], ki[pos], kv[pos-1], ki[pos-1]) {
				kv[pos], kv[pos-1] = kv[pos-1], kv[pos]
				ki[pos], ki[pos-1] = ki[pos-1], ki[pos]
				pos--
			}
		} else if better(x, id, kv[K-1], ki[K-1]) {
			kv[K-1] = x
			ki[K-1] = id
			pos := K - 1
			for pos > 0 && better(kv[pos], ki[pos], kv[pos-1], ki[pos-1]) {
				kv[pos], kv[pos-1] = kv[pos-1], kv[pos]
				ki[pos], ki[pos-1] = ki[pos-1], ki[pos]
				pos--
			}
		}
	}
	keep := klen
	if TOP_P < 1.0 {
		mx := float64(kv[0])
		sum := 0.0
		for i := 0; i < keep; i++ {
			sum += math.Exp(float64(kv[i]) - mx)
		}
		cum := 0.0
		cut := keep
		for i := 0; i < keep; i++ {
			cum += math.Exp(float64(kv[i])-mx) / sum
			if cum >= float64(TOP_P) {
				cut = i + 1
				break
			}
		}
		keep = cut
	}
	if MIN_P > 0.0 {
		thresh := kv[0] + float32(math.Log(float64(MIN_P)))
		cut := keep
		for i := 0; i < keep; i++ {
			if kv[i] < thresh {
				cut = i
				break
			}
		}
		keep = cut
	}
	mx := float64(kv[0])
	invT := 1.0 / float64(TEMP)
	var p [K]float64
	sum := 0.0
	for i := 0; i < keep; i++ {
		p[i] = math.Exp((float64(kv[i]) - mx) * invT)
		sum += p[i]
	}
	for i := 0; i < keep; i++ {
		p[i] /= sum
	}
	*state = lcg(*state)
	u := float64(*state>>11) * (1.0 / 9007199254740992.0)
	cum := 0.0
	pick := uint32(ki[keep-1])
	for i := 0; i < keep; i++ {
		cum += p[i]
		if u < cum {
			pick = uint32(ki[i])
			break
		}
	}
	return pick | (uint32(keep) << 24)
}

func runSampler(iterations uint64) {
	logits := make([]float32, V)
	s := uint64(123456789)
	for i := 0; i < V; i++ {
		s = lcg(s)
		raw := int((s>>52)&0xFFF) - 2048
		logits[i] = float32(raw) * 0.01
	}
	state := s
	warm := state
	_ = sampleOnce(logits, &warm)
	var tokenSum, keptSum uint64
	t0 := time.Now()
	for i := uint64(0); i < iterations; i++ {
		r := sampleOnce(logits, &state)
		tokenSum += uint64(r & 0xFFFFFF)
		keptSum += uint64(r >> 24)
	}
	ns := float64(time.Since(t0).Nanoseconds()) / float64(iterations)
	fmt.Printf("workload=sampler ns_per_iter=%.3f checksum=%d kept=%d\n", ns, tokenSum, keptSum)
}

// ---------------- matvec ----------------
const MV_N = 2048

func runMatvec(iterations uint64) {
	m := make([]int8, MV_N*MV_N)
	x := make([]int8, MV_N)
	s := uint64(777777777)
	for i := range m {
		s = lcg(s)
		m[i] = int8(int((s>>56)&0xFF) - 128)
	}
	for i := range x {
		s = lcg(s)
		x[i] = int8(int((s>>56)&0xFF) - 128)
	}
	out := make([]int32, MV_N)
	one := func() uint64 {
		var total int64
		for r := 0; r < MV_N; r++ {
			row := m[r*MV_N : (r+1)*MV_N]
			var acc int32
			for c := 0; c < MV_N; c++ {
				acc += int32(row[c]) * int32(x[c])
			}
			out[r] = acc
			total += int64(acc)
		}
		return uint64(total)
	}
	_ = one()
	var checksum uint64
	t0 := time.Now()
	for i := uint64(0); i < iterations; i++ {
		checksum += one()
	}
	ns := float64(time.Since(t0).Nanoseconds()) / float64(iterations)
	fmt.Printf("workload=matvec ns_per_iter=%.3f checksum=%d\n", ns, checksum)
}

// ---------------- sort ----------------
const SORT_N = 500000

func runSort(iterations uint64) {
	base := make([]uint64, SORT_N)
	s := uint64(42424242)
	for i := 0; i < SORT_N; i++ {
		s = lcg(s)
		base[i] = s >> 11
	}
	work := make([]uint64, SORT_N)
	one := func(checksum bool) uint64 {
		copy(work, base)
		slices.Sort(work)
		if checksum {
			return work[0] + work[SORT_N/2] + work[SORT_N-1]
		}
		return 0
	}
	_ = one(false)
	var checksum uint64
	t0 := time.Now()
	for i := uint64(0); i < iterations; i++ {
		checksum += one(true)
	}
	ns := float64(time.Since(t0).Nanoseconds()) / float64(iterations)
	fmt.Printf("workload=sort ns_per_iter=%.3f checksum=%d\n", ns, checksum)
}

func main() {
	if len(os.Args) < 2 {
		fmt.Fprintln(os.Stderr, "usage: bench <sampler|matvec|sort> [iterations]")
		os.Exit(2)
	}
	w := os.Args[1]
	var iterations uint64
	if len(os.Args) > 2 {
		iterations, _ = strconv.ParseUint(os.Args[2], 10, 64)
	}
	switch w {
	case "sampler":
		if iterations == 0 {
			iterations = 300
		}
		runSampler(iterations)
	case "matvec":
		if iterations == 0 {
			iterations = 200
		}
		runMatvec(iterations)
	case "sort":
		if iterations == 0 {
			iterations = 8
		}
		runSort(iterations)
	default:
		fmt.Fprintf(os.Stderr, "unknown workload: %s\n", w)
		os.Exit(2)
	}
}
