# Blood pilot: `api_path` alias rule

This is an isolated pilot, not production code. It ports the pure rule in
`app/host/server/api-paths.mjs` to Blood and compares the two outputs.
Nothing in the Node host or app imports or runs this package.

## What is here

- `api_paths.blood`: `api_path(path: str) -> str`. It maps Anthropic's duplicated
  `/v1/v1/messages` aliases to `/v1/messages`, ignores trailing slashes only for
  the alias lookup, and returns every other path unchanged.
- `api_paths_tests.blood`: Blood tests for the alias, pass-through, and
  multiple-trailing-slash cases.
- `main.blood`: one-argument CLI that prints the normalized path; with no
  argument it prints usage to stderr and exits 2.
- `compare.mjs`: runs 14 fixtures through both Node `apiPath` and the built
  Blood binary and fails on any mismatch.

## Verified with Blood 0.0.23 (macOS arm64)

Installed from the official SHA-256 verified installer into `~/.blood`.

| Check | Result |
| --- | --- |
| `blood test` | 3 passed, 0 failed, 0 refused |
| `blood check` | ok |
| `blood lint` | 0 findings |
| `blood build -o <tmp>/strats-blood-api-path` | ok |
| `node app/host/blood-pilot/compare.mjs <binary>` | all 14 fixtures match |
| CLI with no argument | usage on stderr, exit 2 |
| `cd app/host && node --test tests/connect-urls.test.mjs` | 4 passed, 0 failed |

Local `blood new` layout note: version 0.0.23 creates `package.blood` and
`main.blood` at the package root (no `src/` folder). Blood 0.0.23 also rejects
`let mut` and requires borrowed `str` parameters to be cloned when returned.

## Caveats

Blood is early pre-alpha: no backward compatibility before 1.0, known ownership
checker gaps, and unaudited crypto/TLS. This pilot touches no network, crypto,
TLS, files, models, or production wiring. It is evidence for deciding whether to
try a larger piece, not a recommendation to rewrite the backend.

## Rollback

Delete this folder and, if desired, `~/.blood`. No production files or
configuration were changed.
