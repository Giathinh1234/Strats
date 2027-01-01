// metal/src/engine/arena_budget.h - how big the SSD-streaming expert arena may be (stream.h), and how much the engine may
// hold resident in all.  The rule itself now lives in Blood: engine/blood/arena_budget/arena_budget.blood, compiled
// to libstrata_blood_arena.a and called through the C ABI in strata_blood_arena.h.  The previous C++ header-only copy
// remains in arena_budget_cpp.h as a build fallback when the Blood compiler is unavailable (STRATA_BLOOD_ARENA=OFF
// or Blood not found), so platforms without Blood still build the engine.
//
// The arena is anonymous memory the GPU needs resident while a command buffer runs.  It must leave room for macOS and the
// desktop, and for the other big memory the engine itself uses while it runs.  See arena_budget_cpp.h and the Blood
// source for the measurements and reasoning behind each rule.
#pragma once

#if defined(STRATA_BLOOD_ARENA)
#include "strata_blood_arena.h"

#include <algorithm>
#include <cstddef>

namespace strata::metal_engine {

struct ArenaMem {
    double phys = 0;
    double working_set = 0;
    double allocated = 0;
    double available = 0;
    double ple_mapped = 0;
    double proc_footprint = 0;
    double filecache_min = 0;
    double keep_gb = -1;
    double arena_gb = -1;
    double leave_share = -1;
    bool from_avail = false;
};

constexpr double kGB = 1e9;
constexpr double kLeaveShare = 0.40;
constexpr double kResidentLeaveShare = 0.30;
constexpr double kBigMac = 64.0 * kGB;
constexpr double kFileCacheHeadroom = 12.0 * kGB;

inline strata_blood_arena_ArenaMem blood_mem(const ArenaMem& m) {
    strata_blood_arena_ArenaMem c{};
    c.phys = m.phys;
    c.working_set = m.working_set;
    c.allocated = m.allocated;
    c.available = m.available;
    c.ple_mapped = m.ple_mapped;
    c.proc_footprint = m.proc_footprint;
    c.filecache_min = m.filecache_min;
    c.keep_gb = m.keep_gb;
    c.arena_gb = m.arena_gb;
    c.leave_share = m.leave_share;
    c.from_avail = m.from_avail ? 1 : 0;
    return c;
}

inline double arena_keep(const ArenaMem& m) {
    const strata_blood_arena_ArenaMem c = blood_mem(m);
    return strata_blood_arena_keep(&c);
}

inline double footprint_cap(const ArenaMem& m) {
    const strata_blood_arena_ArenaMem c = blood_mem(m);
    return strata_blood_arena_footprint_cap(&c);
}

inline double resident_cap(const ArenaMem& m) {
    const strata_blood_arena_ArenaMem c = blood_mem(m);
    return strata_blood_arena_resident_cap(&c);
}

inline double footprint_base(const ArenaMem& m) {
    const strata_blood_arena_ArenaMem c = blood_mem(m);
    return strata_blood_arena_footprint_base(&c);
}

inline double arena_avail(double free_b, double purgeable_b, double inactive_b, double speculative_b, double file_b) {
    return strata_blood_arena_avail(free_b, purgeable_b, inactive_b, speculative_b, file_b);
}

inline double arena_ple_reserve(const ArenaMem& m) {
    const strata_blood_arena_ArenaMem c = blood_mem(m);
    return strata_blood_arena_ple_reserve(&c);
}

inline double arena_budget(const ArenaMem& m) {
    const strata_blood_arena_ArenaMem c = blood_mem(m);
    return strata_blood_arena_budget(&c);
}

struct FootprintPlan {
    double arena = 0, base = 0, ple = 0, total = 0, cap = 0;
    bool over() const { return total > cap + 1e6; }
};

inline FootprintPlan footprint_plan(const ArenaMem& m, double arena) {
    const strata_blood_arena_ArenaMem c = blood_mem(m);
    const strata_blood_arena_FootprintPlan out = strata_blood_arena_footprint_plan(&c, arena);
    return FootprintPlan{out.arena, out.base, out.ple, out.total, out.cap};
}

inline bool resident_fits(double phys, double working_set, double model_bytes, double overhead) {
    return strata_blood_arena_resident_fits(phys, working_set, model_bytes, overhead);
}

inline double arena_shrink(const ArenaMem& m, double planned, double available_now) {
    const strata_blood_arena_ArenaMem c = blood_mem(m);
    return strata_blood_arena_shrink(&c, planned, available_now);
}

inline bool arena_grow(const ArenaMem& m, double available_now, double step, double unfilled = 0) {
    const strata_blood_arena_ArenaMem c = blood_mem(m);
    return strata_blood_arena_grow(&c, available_now, step, unfilled);
}

template <class Avail>
inline size_t arena_fill_plan(const ArenaMem& m, const double* cost, size_t n, double step, Avail avail, double reserved = 0) {
    size_t i = 0;
    double filled = 0;
    while (i < n) {
        double s = 0;
        size_t j = i;
        while (j < n && (s < step || j == i)) s += cost[j++];
        if (!arena_grow(m, avail(filled), s, std::max(0.0, reserved - filled))) break;
        filled += s;
        i = j;
    }
    return i;
}

}  // namespace strata::metal_engine
#else
#include "arena_budget_cpp.h"
#endif
