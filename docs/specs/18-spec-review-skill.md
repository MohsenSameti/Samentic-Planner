# Spec: Spec and plan review skill

## Goal
Add a project-local `spec-review` skill that reviews specs, plans, and implementation changes together, using the review discipline of `ponytail-review`. Make compliance with the spec, plan, and any supplied business document explicit while reporting only defects introduced by the selected changes.

## Current state
- `spec-then-plan` creates numbered specs in `docs/specs/` and matching plans in the gitignored `docs/plans/` directory.
- The project has no `spec-review` skill.
- The user approved the review behavior and implementation sequence in the conversation before authorizing creation with `proceed`.

## What needs to change
- Create `.agents/skills/spec-review/SKILL.md` with discoverable frontmatter, usage examples, scope resolution, document discovery, review instructions, and a report format.
- Resolve specs by issue number, name, slug, or path; pair plans by filename and references, including ignored files. Clarify ambiguous matches rather than guessing.
- Honor an explicit branch comparison, commit, commit range, or file selection. Without an explicit comparison, inspect staged, unstaged, and relevant untracked changes. Stop early when the selected scope has no changes; never select the latest commit automatically.
- Review document defects and implementation defects, tracing affected requirements across the spec, plan, and supplied business context. Never request a business document.
- Require a causal link to the selected changes and baseline evidence for findings; exclude pre-existing bugs and stylistic preferences. Distinguish unfinished work from a regression or a false completion claim.
- Keep historical reviews consistent with their Git snapshots. Identify local ignored plans as supplementary context when their historical version cannot be established.
- Keep reviews read-only, including no fixes, branch changes, planning artifacts, commits, or automatic implementation.
- Adapt Ponytail's concrete scenarios, evidence checks, small corrections, and severity-based findings. Record upstream attribution.

## Out of scope
- Application code or UI changes.
- Installing the upstream skill, changing `spec-then-plan`, or adding review automation and scripts.
- Automatically correcting findings, writing review reports to disk, or committing changes.

## Acceptance criteria
- A spec selector resolves documents independently of the Git scope; a clean worktree with no explicit comparison produces an early stop and examples of valid scopes.
- Staged changes, unstaged changes, untracked additions, deletions, ambiguous selectors, explicit ranges, merge/root commits, missing documents, and ignored plans have defined handling.
- The review checks both documents and implementation, and explicitly reports requirement coverage and limitations without requesting optional business material.
- Every finding identifies changed lines or a precise changed-artifact anchor, its baseline, a concrete consequence, the violated requirement where relevant, and a minimal correction.
- Existing defects and unverifiable historical plan claims cannot be presented as introduced defects.
- The skill's frontmatter and scenario behavior are checked; `pnpm test` and `pnpm build` are run and results recorded.

## Implementation Notes & Decisions
- Added `.agents/skills/spec-review/SKILL.md` with upstream Ponytail attribution and prose invocation examples; no parser, executable review scripts, application code, or UI changes were needed.
- Spec identity and comparison scope are independent. Empty/default scopes stop before document review; explicit comparisons retain their requested baseline, including the distinction between two-dot and three-dot ranges.
- Findings require evidence that the selected change introduced the problem. Requirement coverage is reported even when there are no findings, and partial delivery is distinguished from a false completion claim.
- Ignored plans are discovered directly. Historical reviews use target-tree document discovery and snapshots; local plans with no historical version are supplementary unless the user designates them as governing requirements. Supplied business documents are checked without ever requesting one.
- Validation: read back the skill; checked its frontmatter contract, ordered sections, spec/plan reference, whitespace, and absence of conflict markers. Manually walked through clean scopes, stage/index differences, untracked additions, ambiguous selectors, missing documents, historical snapshots, ignored plans, optional business material, root/merge commits, pre-existing defects, and unfinished phases. These are instruction walkthroughs, not automated agent-behavior evaluations.
- Verification: `pnpm build` passed. The initial `pnpm test` run passed all 174 backend tests before the tool's 60-second timeout interrupted the frontend run. A separate `pnpm test:frontend` run exited successfully with all 1,058 frontend tests passing (58 files, 69.01 seconds). Both test suites pass; no browser checks were needed because no application or UI behavior changed.
