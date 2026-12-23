# Spec: Smart test selection for task verification

## Goal
Make the automatic test step after each task faster by running only the Vitest files affected by the task's changed files, instead of both full suites every time.

## Current state
- `pnpm test` runs every backend and frontend Vitest file. On a slow machine the full run takes several minutes.
- The Pi task workflow verify gate in `.pi/workflows/task.ts` runs `pnpm test` and `pnpm build` after each task.
- Playwright `.e2e.ts` tests are separate and are not part of `pnpm test`.
- The test suite review found slow files (for example `backend/src/build.test.ts`) and redundant or weak tests. Those test edits are not part of this task.

## What needs to change
- Add a root script `scripts/test-changed.mjs` and a `test:changed` npm script.
- The script finds changed files from `git diff` against a base ref (default `HEAD`) plus untracked files. It also accepts `--base`, `--files`, and `--list`.
- Selection rules:
  - A changed test file is selected directly.
  - A changed source file selects its colocated test, fixture tests with a matching name prefix, and every test that reaches the source through relative imports, including transitive imports.
  - Frontend `.vue`/`.css` changes also select the source-wide guard specs for styles, touch targets, and opacity; `.vue`/`.ts` changes also select the timer guard.
  - A file that a test reads by path instead of importing selects that test.
  - Test configuration, entry files, backend schema, and database migration changes select the whole suite for that side.
  - Backend packaging, build script, and migration changes select the backend build artefact test.
  - Docs-only changes select nothing and exit 0.
  - Playwright `.e2e.ts` files are never selected.
- Run the selected files with Vitest for each affected side, one side after the other, and exit non-zero if any run fails.
- Change the task workflow verify gate to run `pnpm test:changed` instead of `pnpm test`, keeping `pnpm build` as before.
- Document the command, options, selection rules, and when to run the full suite in `docs/TESTING.md`.

## Out of scope
- Deleting, merging, or rewriting existing tests.
- Fixing the slow or flaky tests found in the review.
- Running Playwright tests from `test:changed`.
- Changing CI or adding a test runner for the script itself.

## Acceptance criteria
- `node scripts/test-changed.mjs --list` shows the selected backend and frontend test files for simulated changes.
- Docs-only changes print a message, run no tests, and exit 0.
- Changing `frontend/src/components/WeekView/TaskCard.vue` selects affected frontend tests and not unrelated utils tests.
- Changing `backend/src/db/store.ts` selects backend tests that import or exercise the store.
- Backend migration or packaging changes select the whole backend suite, including `build.test.ts`.
- No `.e2e.ts` file is selected.
- The task workflow verify command runs `pnpm test:changed` and then `pnpm build`.
- `docs/TESTING.md` documents `pnpm test:changed`, the list and files options, the selection rules, and the full-suite guidance.
- The project still builds.

## Implementation Notes & Decisions
- Selection lives in `scripts/test-changed.mjs`, a plain Node script with no dependencies. It reads changed files from `git diff` plus untracked files.
- The script builds one relative-import graph over both sides. A backend file imported by a frontend test therefore selects that frontend test, and vice versa.
- A deleted source file selects the whole suite for its side, because the graph cannot link existing importers to a file that no longer exists.
- A changed test file is selected directly. Deleted test files need no run.
- Frontend guard specs are chosen by file extension: `.vue`/`.css` changes select the style, touch-target, and opacity guards; `.vue`/`.ts` changes also select the timer guard.
- The script runs each side's Vitest binary with the selected file paths, so no new runner or dependency is added.
- The script is not unit-tested, as the out-of-scope section states. Its selection was checked with `--list` and `--files` simulations and one run of the real command.

## Amendments
- A review of this change found that tests which read a source file by path were never selected. The graph now also links files read through `readFileSync` with a `process.cwd()` or relative path, so editing `frontend/src/App.vue` selects `Header.spec.ts`, and editing `frontend/src/style.css` selects `Header.spec.ts`, `TaskCard.spec.ts`, and `Modal.spec.ts`.
- A root test configuration change selected nothing before, where `pnpm test` ran both suites. Root `package.json`, `pnpm-lock.yaml`, and `pnpm-workspace.yaml` changes now select both suites in full.
- The documented option commands used a forwarded `--`, which the parser rejected. The script now ignores a bare `--`, and `docs/TESTING.md` shows the plain form.
- The guard rule in "What needs to change" now matches the decision notes: `.css` changes do not select the timer guard.
