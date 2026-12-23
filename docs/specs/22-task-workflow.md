# Spec: Pi task workflow

## Goal
Run a task from a reviewed spec through small, independently reviewed changes to a local merge into master.

## Current state
The project uses [pi-subagents 0.90.0](https://github.com/nicobailon/pi-subagents/blob/v0.90.0/docs/workflows.md#scripted-workflows). Its file loader reads a script by path and parses the contents as a JavaScript function body, without compiling TypeScript. The repository has the required skills but no workflow connecting them.

## What needs to change
- Add `.pi/workflows/task.ts` as a directly runnable pi-subagents script, not a module or extension. Use the JavaScript-compatible subset of TypeScript: no imports, exports, inline type annotations or nested async helpers. Document the repository-root invocation `subagent({ workflow: "./.pi/workflows/task.ts", args: { task: "..." }, async: true })` and reject a missing, non-string or blank task before launching children.
- Use top-level `await runs.run(...)` with distinct step and iteration keys, sequential workers in the project checkout, and an explicit return value. Require successful child completion and a validated structured verdict before advancing; a launch receipt or free-text reply is not approval.
- Before writing files, require a clean checkout (including no untracked files) on local `master` or a numbered task branch pointing to the same commit as `master`. Record that base commit. Create the numbered task branch from `master` or reuse the matching branch. Keep all task changes uncommitted until final review passes.
- Use `spec-then-plan` to draft the spec. Have a fresh reviewer compare it with the original task. Revise and re-review until aligned, then create the implementation plan. Preserve the skill’s user approval gates through Pi’s supervisor channel unless the user explicitly delegates both approvals for that run.
- Have a worker implement the smallest independently testable plan item, maintain the checklist and report verification. Have a fresh reviewer check each increment. Fix and re-review findings before advancing. Repeat until the reviewer confirms completion, including required checks and implementation notes.
- Run read-only `spec-review` against the entire proposed change from the recorded base, including staged, unstaged and new task files. Identify the exact file snapshot under review. Send findings to a worker for fixes and re-verification, then repeat the full review until clean. Any change to the snapshot invalidates approval.
- On the same task branch, with `HEAD` and local `master` still at the recorded base, use `git-commit` to commit only the approved snapshot. Before `git-merge` merges into local `master`, require a clean checkout, unchanged `master`, and exactly one task commit whose sole parent is the recorded base and whose tree matches the approved snapshot. Stop and report any mismatch. Report the merge outcome.

## Out of scope
No remote push, changes to existing skills, or execution of the new workflow against this checkout as part of creating it.

## Acceptance criteria
- Review loops have no script-defined iteration cap. Document Pi’s separate [per-run child budget](https://github.com/nicobailon/pi-subagents/blob/v0.90.0/docs/configuration.md#maxsubagentspawnsperrun) (64 by default). Budget exhaustion, failures, missing verdicts, unresolved decisions and unsafe Git state stop the workflow with an explanation, never an implicit pass.
- A rejected spec cannot reach planning, an incomplete increment cannot reach final review, and unresolved findings or failed verification cannot reach commit or merge. A failed commit cannot trigger merge.
- Simulations reject a dirty start or a branch with prior commits outside `master` before writing files. A changed base, an extra commit or a difference between reviewed and committed content prevents merging. A clean branch at the recorded base can complete the workflow with exactly the reviewed changes.
- `subagent({ action: "validate", workflow: "./.pi/workflows/task.ts" })` passes on the source file without a compilation step. Strictly type-check the workflow body in a test wrapper that declares Pi’s injected bindings. Simulate success, rework, invalid input and blocked paths without launching real workers or changing Git history. Run repository tests and build.

## Implementation Notes & Decisions
- The script lives entirely under the project’s `.pi/workflows/`. Pass `args.delegateApprovals: true` only when explicitly delegating both document approvals; otherwise the reviewer asks the parent to relay the user’s decision.
- Pi’s read-only reviewers use `watchdog_diff` and file reads. Host verification commands supply the staged diff and Git facts. An alternate index captures prospective commit contents without staging them in the checkout. Oversized gate output or reused Git evidence stops the run rather than trusting incomplete or stale results.
- A temporary Vitest harness ran 36 checks, including simulated Pi calls, shell syntax checks and strict in-memory type checking. It was removed before merge at the user's request, so the backend suite does not exercise the workflow. Pi validation and a separate Pi sandbox run with mock launches passed. No live task, supervisor conversation, commit or merge was executed by the workflow during verification.
