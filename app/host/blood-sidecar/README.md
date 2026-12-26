# Blood sidecar (Stage 1)

Opt-in Blood 0.0.23 sidecar for four pure Node host modules. The default Node
path is unchanged; this package is not shipped in the app installer yet.

## Modules

- `slot-cache` — `slotCacheMib` budget arithmetic.
- `engine-version` — version parsing/comparison and catalog evaluation.
- `parallel` — `slotGb`, `engineFacts`, `chooseParallel` decisions.
- `mac-memory` — macOS memory mode support/plan decisions.

## Run

```sh
export PATH="$HOME/.blood/bin:$PATH"
cd app/host/blood-sidecar
blood test
blood check
blood lint
blood build -o /private/var/folders/d8/cghgw6kd36x8pcjp8snzkyd80000gn/T/opencode/strats-blood-sidecar
```

Enable from Node with `STRATA_BLOOD_MODULES=all` and
`STRATA_BLOOD_BIN=<binary path>`. Set `STRATA_BLOOD_STRICT=1` to make sidecar
errors throw instead of falling back to JavaScript.

## Caveats

Blood is pre-alpha. This package handles no secrets, crypto, TLS or network I/O.
No engine or C++ changes are included in this stage.
