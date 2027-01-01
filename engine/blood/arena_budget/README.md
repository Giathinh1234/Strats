# Blood arena budget planner

This package is a functional port of `engine/metal/src/engine/arena_budget.h` to Blood 0.0.23.
It decides how much memory the SSD-streaming expert arena may use, how much resident memory
the engine may hold, and how the arena grows or shrinks.

The package has no FFI and no engine calls. It exports a C ABI used by the Metal engine:

- `strata_blood_arena_keep`
- `strata_blood_arena_footprint_cap`
- `strata_blood_arena_resident_cap`
- `strata_blood_arena_footprint_base`
- `strata_blood_arena_avail`
- `strata_blood_arena_ple_reserve`
- `strata_blood_arena_budget`
- `strata_blood_arena_footprint_plan`
- `strata_blood_arena_resident_fits`
- `strata_blood_arena_shrink`
- `strata_blood_arena_grow`

## Test and build

```sh
export PATH="$HOME/.blood/bin:$PATH"
BLOOD_CPU=native blood test
BLOOD_CPU=native blood check
BLOOD_CPU=native blood lint
blood build --release --opt 3 --emit staticlib \
  --emit-header /tmp/strata_blood_arena.h -o /tmp/libstrata_blood_arena.a
```

The engine's CMake build does this automatically when a `blood` compiler is found (see
`STRATA_BLOOD_ARENA` in `engine/metal/CMakeLists.txt`). Without Blood, or with
`-DSTRATA_BLOOD_ARENA=OFF`, `engine/metal/src/engine/arena_budget.h` falls back to
`arena_budget_cpp.h`, the original C++ implementation. The C++ test
`engine/metal/tests/arena_budget_test.cpp` is unchanged and links the Blood static library
when the Blood path is enabled.

`blood build` may leave a stray file named `blood: 4` in this folder; it is ignored.
