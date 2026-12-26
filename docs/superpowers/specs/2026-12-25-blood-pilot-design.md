# The Strats: small Blood pilot

## Why

Evaluate whether Blood (https://github.com/anomalyco/blood) is a good fit for any part of The Strats backend without risking the working Node host. Blood is early pre-alpha: the upstream README warns of no backward compatibility before 1.0, known ownership-checker gaps, and unaudited cryptography and TLS. A full backend rewrite would be a large, high-risk change with no measured payoff. This pilot gives real evidence on a tiny, isolated piece first.

## Goal

Port one pure backend rule to Blood and prove its output matches the existing Node implementation.

- Target: `apiPath` from `app/host/server/api-paths.mjs`.
- The rule maps Anthropic's duplicated `/v1/v1/messages` aliases back to `/v1/messages` (plus `count_tokens`), ignoring trailing slashes for the lookup and leaving every other path unchanged.

## Non-goals

- No replacement or wiring of the Node backend, host, Tauri shell, or engine.
- No network, file-system, TLS, crypto, or model code.
- No UI changes and no change to production behavior.
- No production dependency on Blood.

## Scope

- New isolated package in `app/host/blood-pilot/`.
- Blood library function `api_path(path: str) -> str` with the same behavior as `app/host/server/api-paths.mjs`.
- Blood unit tests in a sibling `*_tests.blood` file covering the existing Node fixtures plus edge cases.
- A tiny CLI entry point that prints the normalized path for one argument.
- A cross-check script/command that runs the same fixture list through the Node module and the built Blood binary and compares stdout.
- Short `app/host/blood-pilot/README.md` recording what was run and what it showed.
- Install the official Blood toolchain locally under `~/.blood` (SHA-256 verified installer). Nothing is added to the repository or app bundle.

## Approaches considered

1. **Full backend rewrite in Blood** — rejected: pre-alpha language, ~33k lines across 175 modules coupled to Tauri, the Python engine, and tests; too risky for an experiment.
2. **New Blood HTTP sidecar** — possible later, but introduces process lifecycle, ports, and packaging risk before the language itself is evaluated.
3. **Isolated pure-function library + CLI, cross-checked against Node** — chosen: small, testable, zero production wiring, easy to remove, and still exercises Blood's toolchain, tests, build, and binary output.

## Constraints

- Keep the Node backend untouched; only new files under `app/host/blood-pilot/` and this design doc.
- Do not load a model or start an engine (swap is high on this 16 GB Mac).
- Do not push to `origin` (Niko1221/Strata); fork `Giathinh1234/Strats` only if committing.
- Blood warnings: not for production use.

## Verification

- `blood test` passes.
- `blood check` and `blood lint` pass.
- `blood build` produces the CLI binary.
- Fixture comparison: Node `apiPath` and Blood CLI return identical output for every fixture, including:
  - `/v1/v1/messages` → `/v1/messages`
  - `/v1/v1/messages/` → `/v1/messages`
  - `/v1/v1/messages/count_tokens` → `/v1/messages/count_tokens`
  - `/v1/messages` → `/v1/messages`
  - `/v1/v1/chat/completions`, `/v1/v1/models`, `/v1/v1/responses`, `/v1/v1/v1/messages`, `/`, empty string → unchanged
- Existing `node --test app/host/tests/connect-urls.test.mjs` still passes (production code unchanged).

## Rollback

- Delete `app/host/blood-pilot/` and this design doc.
- Optionally remove `~/.blood` to uninstall Blood.
- No production files or configuration are touched, so no app rollback is needed.
