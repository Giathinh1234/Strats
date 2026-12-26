# Blood Pilot Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Port the pure `apiPath` alias rule to an isolated Blood package and prove it matches the Node backend on fixtures.

**Architecture:** A standalone Blood package in `app/host/blood-pilot/` contains one pure function, its sibling tests, and a one-argument CLI. A small Node comparison script runs the same fixtures through the existing `app/host/server/api-paths.mjs` and the built Blood binary. No Node production file is imported by Blood or changed.

**Tech Stack:** Blood pre-alpha compiler/toolchain installed under `~/.blood`; Node 26 for the fixture comparison.

**Spec:** `docs/superpowers/specs/2026-12-25-blood-pilot-design.md`

## Global Constraints

- Do not modify or wire the Node host, Tauri shell, engine, or UI.
- Blood is pre-alpha; do not use it for production secrets, crypto, or TLS.
- No model load, engine start, or download; swap is high on this machine.
- Only add files under `app/host/blood-pilot/` plus this plan and the spec.
- Fork `Giathinh1234/Strats` only if a commit/push is explicitly requested; never push `origin` (Niko1221/Strata).

## Review Focus

- An empty path must stay empty and must not crash the CLI.
- Multiple trailing slashes on an alias must normalize the same way as the Node rule.
- A path such as `/v1/messages/` (not an alias key) must remain byte-for-byte unchanged.
- Non-ASCII or unusual paths must pass through unchanged rather than being truncated by byte slicing.
- CLI argument errors must return a non-zero exit code without a stack trace.

---

### Task 1: Install Blood, scaffold the pilot package, implement and test `api_path`

**Files:**
- Create: `app/host/blood-pilot/package.blood`
- Create: `app/host/blood-pilot/src/api_paths.blood`
- Create: `app/host/blood-pilot/src/api_paths_tests.blood`
- Create: `app/host/blood-pilot/src/main.blood`
- Test: `app/host/blood-pilot/src/api_paths_tests.blood`

**Interfaces:**
- Produces: `pub fn api_path(path: str) -> str` in namespace `api_paths`.
- Produces: CLI `main` that reads `std.os.args()[0]` and writes the normalized path plus newline.

- [ ] **Step 1: Install the official Blood toolchain locally**

Run the verified installer from the Blood skill/README:

```sh
curl -fsSL https://github.com/anomalyco/blood/raw/HEAD/tools/install/install.sh -o /tmp/blood-install.sh &&
sh /tmp/blood-install.sh
export PATH="$HOME/.blood/bin:$PATH"
blood --version
```

Expected: `blood --version` prints the installed version. If installation fails, stop and report the exact error; do not substitute a different toolchain.

- [ ] **Step 2: Create the project and learn its generated layout**

```sh
cd /Users/giathinh/strata
blood new app app/host/blood-pilot --name strats_blood_pilot
find app/host/blood-pilot -maxdepth 3 -type f -print
```

Expected: a minimal Blood package exists. Keep the generated layout and adjust paths below if `blood new` uses a different source folder.

- [ ] **Step 3: Write the failing Blood tests**

Create `src/api_paths_tests.blood` (or the sibling test file beside `api_paths.blood` in the generated layout):

```blood
namespace api_paths

test "maps duplicated Anthropic message aliases" {
    assert api_path("/v1/v1/messages") == "/v1/messages"
    assert api_path("/v1/v1/messages/") == "/v1/messages"
    assert api_path("/v1/v1/messages/count_tokens") == "/v1/messages/count_tokens"
    assert api_path("/v1/messages") == "/v1/messages"
}

test "leaves every other path unchanged" {
    for path in ["/v1/v1/chat/completions", "/v1/v1/models", "/v1/v1/responses", "/v1/v1/v1/messages", "/", "", "/v1/messages/"] {
        assert api_path(path) == path
    }
}

test "normalizes multiple trailing slashes only for aliases" {
    assert api_path("/v1/v1/messages///") == "/v1/messages"
    assert api_path("/v1/v1/messages/count_tokens//") == "/v1/messages/count_tokens"
}
```

- [ ] **Step 4: Run tests and confirm they fail for the missing function**

Run: `cd app/host/blood-pilot && blood test`
Expected: FAIL because `api_path` is not defined.

- [ ] **Step 5: Implement `api_path` and the CLI**

Implement `api_path` in the source file with the same rule as `app/host/server/api-paths.mjs`:

- If `path.len() > 1`, remove trailing `/` bytes only for the alias lookup.
- If the cleaned value equals `/v1/v1/messages`, return `/v1/messages`.
- If it equals `/v1/v1/messages/count_tokens`, return `/v1/messages/count_tokens`.
- Otherwise return the original `path` unchanged (including trailing slashes and empty string).

Implement CLI `main` in `src/main.blood`: read `std.os.args()`, print the first argument through `api_path` with a newline, or write a short usage line to stderr and return non-zero when no argument is given. Use the Blood skill's `std.sys.Stdio.write_out` and `std.sys.Stdio.eprintln` patterns; follow the compiler's diagnostics if exact syntax differs.

- [ ] **Step 6: Run tests to verify they pass**

Run: `cd app/host/blood-pilot && blood test`
Expected: PASS for all three tests.

- [ ] **Step 7: Add the isolated package guard**

Confirm `git diff --name-only` shows no modified production files, only new files under `app/host/blood-pilot/` (plus the spec/plan docs).

### Task 2: Build the CLI, compare fixtures with Node, and document evidence

**Files:**
- Create: `app/host/blood-pilot/compare.mjs`
- Create: `app/host/blood-pilot/README.md`
- Create: `app/host/blood-pilot/.gitignore` (ignore build output if generated inside the folder)

**Interfaces:**
- Consumes: `api_path` behavior from Task 1 and `apiPath` from `app/host/server/api-paths.mjs`.
- Produces: `node app/host/blood-pilot/compare.mjs <path-to-blood-binary>` that exits 0 only when all fixture outputs match.

- [ ] **Step 1: Write the Node comparison script**

`compare.mjs` imports `apiPath` from `../server/api-paths.mjs` and `spawnSync` from `node:child_process`. It runs the built binary with each fixture as its single argument and compares trimmed stdout byte-for-byte with the Node result. Fixtures must include:

```js
['/v1/v1/messages', '/v1/v1/messages/', '/v1/v1/messages///', '/v1/v1/messages/count_tokens',
 '/v1/v1/messages/count_tokens/', '/v1/messages', '/v1/messages/', '/v1/v1/chat/completions',
 '/v1/v1/models', '/v1/v1/responses', '/v1/v1/v1/messages', '/', '', '/café/v1/v1/messages']
```

Print each mismatch and exit 1; print a pass summary and exit 0 when all match.

- [ ] **Step 2: Run lint/check and build the binary**

```sh
export PATH="$HOME/.blood/bin:$PATH"
cd /Users/giathinh/strata/app/host/blood-pilot
blood check
blood lint
blood build -o /private/var/folders/d8/cghgw6kd36x8pcjp8snzkyd80000gn/T/opencode/strats-blood-api-path
```

Expected: check and lint pass; build creates the executable.

- [ ] **Step 3: Compare Node and Blood outputs**

```sh
cd /Users/giathinh/strata
node app/host/blood-pilot/compare.mjs /private/var/folders/d8/cghgw6kd36x8pcjp8snzkyd80000gn/T/opencode/strats-blood-api-path
```

Expected: all fixtures match, exit 0.

- [ ] **Step 4: Test CLI error behavior**

```sh
/private/var/folders/d8/cghgw6kd36x8pcjp8snzkyd80000gn/T/opencode/strats-blood-api-path; echo $?
```

Expected: usage text on stderr and a non-zero exit status, with no stack trace.

- [ ] **Step 5: Confirm production tests still pass and record results**

```sh
cd /Users/giathinh/strata
node --test app/host/tests/connect-urls.test.mjs
```

Expected: PASS. Write `app/host/blood-pilot/README.md` with the commands run, Blood version, test/check/lint/build results, fixture count, and the explicit caveat that this is an isolated pre-alpha pilot with no production wiring. Report results to the user; do not commit or push without approval.
