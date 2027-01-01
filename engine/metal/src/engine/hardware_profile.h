// metal/src/engine/hardware_profile.h - versioned hardware formulas for the Metal window.
//
// The engine has always had chip-specific kernel choices in window.cpp. This header collects the
// memory/scheduling defaults that should follow the machine without asking the user to set an
// environment variable. It is pure arithmetic on a device name and RAM size so the rules can be
// unit-tested without a GPU or a model.
//
// Safety rule: a profile may choose among existing measured defaults. It must not pretend that
// unified memory makes a model larger than RAM resident. The SSD expert stream and arena budget
// remain the source of truth for memory safety. Explicit STRATA_METAL_* environment variables
// still override profile defaults at their call sites.
#pragma once

#include <cctype>
#include <cstdint>
#include <string>

#if defined(__APPLE__)
#include <sys/sysctl.h>
#endif

namespace strata::metal_engine {

struct HardwareProfile {
    // Stable id printed in logs and used by tests. Change the suffix when a formula changes.
    const char* id = "generic-metal-v1";
    int chip_generation = 0;              // 1 for M1, 5 for M5, 0 when the name is unknown
    uint64_t memory_bytes = 0;
    int prompt_chunk_default = 0;         // 0 = use the legacy RAM-size formula in window.cpp
    int prompt_chunk_max = 4096;          // adaptive candidates larger than this are not tried
    int prompt_prefetch_all_min = 97;     // prompt rows below this use demand-only next-layer reads
    int io_threads = 6;                   // ExpertStream read thread default
    int prefetch_top = 0;                 // 0 = keep ExpertStream's expert-size rule
    const char* note = "legacy Metal formula";
};

struct AppleChipInfo {
    int generation = 0;
    bool pro = false;
    bool max = false;
    bool ultra = false;

    bool base_model() const { return generation > 0 && !pro && !max && !ultra; }
};

inline AppleChipInfo apple_chip_info(const std::string& device) {
    AppleChipInfo chip;
    const std::string token = "Apple M";
    size_t pos = device.find(token);
    if (pos == std::string::npos) {
        // Some call sites may pass only the brand suffix ("M5 Pro").
        pos = device.find("M");
        if (pos == std::string::npos || (pos > 0 && std::isdigit(static_cast<unsigned char>(device[pos - 1])))) return chip;
    } else {
        pos += token.size() - 1;  // points at 'M'
    }
    size_t digit = pos + 1;
    int generation = 0;
    bool saw_digit = false;
    while (digit < device.size() && device[digit] >= '0' && device[digit] <= '9') {
        generation = generation * 10 + (device[digit] - '0');
        ++digit;
        saw_digit = true;
    }
    if (!saw_digit || generation <= 0) return chip;
    chip.generation = generation;
    const std::string suffix = device.substr(digit);
    chip.pro = suffix.find("Pro") != std::string::npos;
    chip.max = suffix.find("Max") != std::string::npos;
    chip.ultra = suffix.find("Ultra") != std::string::npos;
    return chip;
}

inline int apple_chip_generation(const std::string& device) {
    return apple_chip_info(device).generation;
}

inline bool small_apple_memory(uint64_t bytes) {
    // macOS reports 16 GiB machines as about 17.18 GB. Use 20 decimal GB as the class boundary so
    // 16 GB kits match while 24/32 GB kits do not.
    return bytes > 0 && bytes <= (20ull * 1000ull * 1000ull * 1000ull);
}

inline HardwareProfile hardware_profile_for(const std::string& device, uint64_t memory_bytes, int cpu_count = 0) {
    (void) cpu_count;  // reserved for future efficiency-core formulas; RAM/device name are enough today
    const AppleChipInfo chip = apple_chip_info(device);
    if (chip.generation > 0 && small_apple_memory(memory_bytes)) {
        // The 16 GB Apple Silicon formula:
        // - keep the safe 1024-row prompt default (larger scratch is adaptive only when it fits);
        // - cap adaptive chunks at 2048 because 3072/4096 scratch cannot coexist with the model,
        //   KV, drafter and macOS on this class;
        // - keep the measured short-prompt prefetch threshold and six IO threads.
        // Base M5/16 gets its own stable id because it is the machine this branch was measured on;
        // M1–M4 share the same conservative values. Pro/Max/Ultra suffixes never take the base row.
        const bool exact_m5_base = chip.generation == 5 && chip.base_model();
        return HardwareProfile{
            exact_m5_base ? "apple-m5-16gb-v1" : "apple-small-16gb-v1",
            chip.generation,
            memory_bytes,
            1024,
            2048,
            97,
            6,
            0,
            "16 GB unified memory: SSD expert streaming stays on; prompt scratch is capped conservatively",
        };
    }

    // Larger Apple Silicon and unknown Metal devices keep the historical formula. In particular,
    // M5 Pro/Max/Ultra machines must not inherit the 16 GB cap.
    HardwareProfile p;
    p.chip_generation = chip.generation;
    p.memory_bytes = memory_bytes;
    if (chip.generation > 0) p.id = "apple-silicon-v1";
    return p;
}

#if defined(__APPLE__)
inline std::string apple_device_name_sysctl() {
    char value[256] = {};
    size_t length = sizeof(value);
    if (sysctlbyname("machdep.cpu.brand_string", value, &length, nullptr, 0) == 0) return std::string(value);
    return {};
}

inline uint64_t hardware_memory_sysctl() {
    uint64_t bytes = 0;
    size_t length = sizeof(bytes);
    sysctlbyname("hw.memsize", &bytes, &length, nullptr, 0);
    return bytes;
}

inline HardwareProfile detect_hardware_profile() {
    return hardware_profile_for(apple_device_name_sysctl(), hardware_memory_sysctl());
}
#else
inline HardwareProfile detect_hardware_profile() { return HardwareProfile{}; }
#endif

}  // namespace strata::metal_engine
