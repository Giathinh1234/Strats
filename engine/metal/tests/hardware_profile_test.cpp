// metal/tests/hardware_profile_test.cpp - pure hardware formula selection. No GPU or model.
#include "../src/engine/hardware_profile.h"

#include <cstdio>
#include <string>

using strata::metal_engine::HardwareProfile;
using strata::metal_engine::hardware_profile_for;

static int failures = 0;

static void expect(bool ok, const std::string& what) {
    std::printf("%s  %s\n", ok ? "ok  " : "FAIL", what.c_str());
    failures += !ok;
}

int main() {
    const uint64_t gb16 = 17'179'869'184ull;   // hw.memsize on a 16 GiB Mac
    const uint64_t gb32 = 34'359'738'368ull;
    const uint64_t gb128 = 137'438'953'472ull;

    for (int g = 1; g <= 5; ++g) {
        const std::string name = "Apple M" + std::to_string(g);
        const HardwareProfile p = hardware_profile_for(name, gb16, 10);
        const char* expected_id = g == 5 ? "apple-m5-16gb-v1" : "apple-small-16gb-v1";
        expect(p.chip_generation == g, name + ": generation parsed");
        expect(std::string(p.id) == expected_id, name + " 16 GB uses the versioned base formula");
        expect(p.prompt_chunk_default == 1024, name + " 16 GB keeps the 1024 prompt default");
        expect(p.prompt_chunk_max == 2048, name + " 16 GB caps adaptive prompt chunks at 2048");
        expect(p.prompt_prefetch_all_min == 97, name + " keeps the measured prefetch threshold");
        expect(p.io_threads == 6, name + " keeps six IO threads");
    }

    const HardwareProfile m5pro16 = hardware_profile_for("Apple M5 Pro", gb16, 12);
    expect(m5pro16.chip_generation == 5, "M5 Pro generation parsed");
    expect(std::string(m5pro16.id) == "apple-small-16gb-v1", "M5 Pro suffix does not take the base M5 id");

    const HardwareProfile future = hardware_profile_for("Apple M10", gb16, 20);
    expect(future.chip_generation == 10, "multi-digit chip generation parses as 10, not M1");
    expect(std::string(future.id) == "apple-small-16gb-v1", "future M10 small Mac uses the shared small formula");

    const HardwareProfile m5max = hardware_profile_for("Apple M5 Max", gb128, 18);
    expect(m5max.chip_generation == 5, "M5 Max generation parsed");
    expect(std::string(m5max.id) == "apple-silicon-v1", "M5 Max does not use the 16 GB formula");
    expect(m5max.prompt_chunk_default == 0, "M5 Max keeps the legacy RAM-size chunk default");
    expect(m5max.prompt_chunk_max == 4096, "M5 Max keeps 4096 adaptive headroom");

    const HardwareProfile m4_32 = hardware_profile_for("Apple M4 Max", gb32, 14);
    expect(std::string(m4_32.id) == "apple-silicon-v1", "32 GB Apple Silicon keeps the general formula");
    expect(m4_32.prompt_chunk_max == 4096, "32 GB is not capped by the 16 GB profile");

    const HardwareProfile unknown_small = hardware_profile_for("Unknown Metal Device", gb16, 8);
    expect(unknown_small.chip_generation == 0, "unknown device generation is zero");
    expect(std::string(unknown_small.id) == "generic-metal-v1", "unknown device keeps the generic formula");
    expect(unknown_small.prompt_chunk_max == 4096, "unknown device is not capped by chip-name guessing");

    const HardwareProfile no_memory = hardware_profile_for("Apple M5", 0, 10);
    expect(std::string(no_memory.id) == "apple-silicon-v1", "missing RAM does not select the small formula");

    std::printf("%s\n", failures ? "FAILED" : "all passed");
    return failures ? 1 : 0;
}
