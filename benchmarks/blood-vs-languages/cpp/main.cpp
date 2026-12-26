// Benchmark workloads for the Blood vs Rust vs C++ vs Swift vs Go comparison.
// Build: clang++ -O3 -std=c++20 -mcpu=native main.cpp -o bench
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

static constexpr uint64_t LCG_A = 6364136223846793005ULL;
static constexpr uint64_t LCG_C = 1442695040888963407ULL;

template <class F>
static double time_ns_per_iter(uint64_t iterations, F&& fn) {
    const auto t0 = std::chrono::steady_clock::now();
    for (uint64_t i = 0; i < iterations; ++i) fn(i);
    const auto t1 = std::chrono::steady_clock::now();
    return (double)std::chrono::duration_cast<std::chrono::nanoseconds>(t1 - t0).count() / (double)iterations;
}

// ---------------- sampler ----------------
static constexpr int V = 151936;
static constexpr int K = 40;
static constexpr float TOP_P = 0.95f;
static constexpr float MIN_P = 0.05f;
static constexpr float TEMP = 0.7f;

static inline bool better(float x, int id, float y, int jid) {
    return x > y || (x == y && id < jid);
}

static uint32_t sample_once(const std::vector<float>& logits, uint64_t& state) {
    float kv[K];
    int ki[K];
    int klen = 0;
    for (int id = 0; id < V; ++id) {
        const float x = logits[(size_t)id];
        if (klen < K) {
            int pos = klen++;
            kv[pos] = x;
            ki[pos] = id;
            while (pos > 0 && better(kv[pos], ki[pos], kv[pos - 1], ki[pos - 1])) {
                std::swap(kv[pos], kv[pos - 1]);
                std::swap(ki[pos], ki[pos - 1]);
                --pos;
            }
        } else if (better(x, id, kv[K - 1], ki[K - 1])) {
            kv[K - 1] = x;
            ki[K - 1] = id;
            int pos = K - 1;
            while (pos > 0 && better(kv[pos], ki[pos], kv[pos - 1], ki[pos - 1])) {
                std::swap(kv[pos], kv[pos - 1]);
                std::swap(ki[pos], ki[pos - 1]);
                --pos;
            }
        }
    }
    int keep = klen;
    if (TOP_P < 1.0f) {
        const double mx = (double)kv[0];
        double sum = 0.0;
        for (int i = 0; i < keep; ++i) sum += std::exp((double)kv[i] - mx);
        double cum = 0.0;
        int cut = keep;
        for (int i = 0; i < keep; ++i) {
            cum += std::exp((double)kv[i] - mx) / sum;
            if (cum >= (double)TOP_P) { cut = i + 1; break; }
        }
        keep = cut;
    }
    if (MIN_P > 0.0f) {
        const float thresh = kv[0] + std::log(MIN_P);
        int cut = keep;
        for (int i = 0; i < keep; ++i) {
            if (kv[i] < thresh) { cut = i; break; }
        }
        keep = cut;
    }
    const double mx = (double)kv[0];
    const double inv_t = 1.0 / (double)TEMP;
    double p[K];
    double sum = 0.0;
    for (int i = 0; i < keep; ++i) {
        p[i] = std::exp(((double)kv[i] - mx) * inv_t);
        sum += p[i];
    }
    for (int i = 0; i < keep; ++i) p[i] /= sum;
    state = state * LCG_A + LCG_C;
    const double u = (double)(state >> 11) * (1.0 / 9007199254740992.0);
    double cum = 0.0;
    uint32_t pick = (uint32_t)ki[keep - 1];
    for (int i = 0; i < keep; ++i) {
        cum += p[i];
        if (u < cum) { pick = (uint32_t)ki[i]; break; }
    }
    return pick | ((uint32_t)keep << 24);
}

static int run_sampler(uint64_t iterations) {
    std::vector<float> logits((size_t)V);
    uint64_t s = 123456789ULL;
    for (int i = 0; i < V; ++i) {
        s = s * LCG_A + LCG_C;
        const int raw = (int)((s >> 52) & 0xFFFULL) - 2048;
        logits[(size_t)i] = (float)raw * 0.01f;
    }
    uint64_t state = s;
    // Untimed warmup on a copy of the state.
    uint64_t warm = state;
    (void)sample_once(logits, warm);
    uint64_t token_sum = 0, kept_sum = 0;
    const double ns = time_ns_per_iter(iterations, [&](uint64_t) {
        const uint32_t r = sample_once(logits, state);
        token_sum += (uint64_t)(r & 0xFFFFFFu);
        kept_sum += (uint64_t)(r >> 24);
    });
    std::printf("workload=sampler ns_per_iter=%.3f checksum=%llu kept=%llu\n",
                ns, (unsigned long long)token_sum, (unsigned long long)kept_sum);
    return 0;
}

// ---------------- matvec ----------------
static constexpr int MV_N = 2048;
static int run_matvec(uint64_t iterations) {
    std::vector<int8_t> m((size_t)MV_N * MV_N);
    std::vector<int8_t> x((size_t)MV_N);
    uint64_t s = 777777777ULL;
    for (size_t i = 0; i < m.size(); ++i) {
        s = s * LCG_A + LCG_C;
        m[i] = (int8_t)((int)((s >> 56) & 0xFFULL) - 128);
    }
    for (int i = 0; i < MV_N; ++i) {
        s = s * LCG_A + LCG_C;
        x[(size_t)i] = (int8_t)((int)((s >> 56) & 0xFFULL) - 128);
    }
    std::vector<int32_t> out((size_t)MV_N);
    auto one = [&]() {
        int64_t total = 0;
        for (int r = 0; r < MV_N; ++r) {
            const int8_t* row = m.data() + (size_t)r * MV_N;
            int32_t acc = 0;
            for (int c = 0; c < MV_N; ++c) acc += (int32_t)row[c] * (int32_t)x[(size_t)c];
            out[(size_t)r] = acc;
            total += (int64_t)acc;
        }
        return (uint64_t)total;
    };
    (void)one();
    uint64_t checksum = 0;
    const double ns = time_ns_per_iter(iterations, [&](uint64_t) { checksum += one(); });
    std::printf("workload=matvec ns_per_iter=%.3f checksum=%llu\n", ns,
                (unsigned long long)checksum);
    return 0;
}

// ---------------- sort ----------------
static constexpr int SORT_N = 500000;
static int run_sort(uint64_t iterations) {
    std::vector<uint64_t> base((size_t)SORT_N);
    uint64_t s = 42424242ULL;
    for (int i = 0; i < SORT_N; ++i) {
        s = s * LCG_A + LCG_C;
        base[(size_t)i] = s >> 11;
    }
    std::vector<uint64_t> work((size_t)SORT_N);
    auto one = [&](bool checksum) {
        std::memcpy(work.data(), base.data(), base.size() * sizeof(uint64_t));
        std::sort(work.begin(), work.end());
        if (checksum) return work[0] + work[SORT_N / 2] + work[SORT_N - 1];
        return (uint64_t)0;
    };
    (void)one(false);
    uint64_t checksum = 0;
    const double ns = time_ns_per_iter(iterations, [&](uint64_t) { checksum += one(true); });
    std::printf("workload=sort ns_per_iter=%.3f checksum=%llu\n", ns,
                (unsigned long long)checksum);
    return 0;
}

int main(int argc, char** argv) {
    if (argc < 2) {
        std::fprintf(stderr, "usage: bench <sampler|matvec|sort> [iterations]\n");
        return 2;
    }
    const std::string w = argv[1];
    uint64_t iterations = argc > 2 ? std::strtoull(argv[2], nullptr, 10) : 0;
    if (w == "sampler") return run_sampler(iterations ? iterations : 300);
    if (w == "matvec") return run_matvec(iterations ? iterations : 200);
    if (w == "sort") return run_sort(iterations ? iterations : 8);
    std::fprintf(stderr, "unknown workload: %s\n", w.c_str());
    return 2;
}
