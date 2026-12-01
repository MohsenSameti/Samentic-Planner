# Implementation Plan: Spec and plan review skill
(references Spec: docs/specs/18-spec-review-skill.md)

The user approved the design and ordered workflow in the conversation, then authorized implementation with `proceed`.

## Phase 1: Ground the skill in existing conventions
- [x] Read `spec-then-plan`, `AGENTS.md`, and `docs/TESTING.md`.
- [x] Read the upstream `ponytail-review` source and record attribution.
- [x] Confirm project skill locations and spec/plan naming, including ignored plans.

This establishes the source behavior and project requirements before drafting.

## Phase 2: Write the review instructions
- [x] Create `.agents/skills/spec-review/SKILL.md` with frontmatter and invocation examples.
- [x] Define selectors, explicit comparisons, default uncommitted scope, and early-stop behavior.
- [x] Define document and implementation review, optional business context, baseline evidence, and handling of partial work.
- [x] Define a severity-based report with requirement coverage and verification limits.

## Phase 3: Verification & Quality Checks
- [x] Read the completed skill and check frontmatter, internal consistency, and source attribution.
- [x] Walk through clean/default, staged/unstaged/untracked, named/ambiguous selector, historical comparison, ignored-plan, optional-business, and existing-bug scenarios.
- [x] Check whitespace and Git status; preserve unrelated work.
- [x] Run `pnpm test` per `docs/TESTING.md`; backend passed, initial frontend invocation timed out, and a separate `pnpm test:frontend` run passed all frontend tests.
- [x] Run `pnpm build` as required by `AGENTS.md`.
- [x] Record implementation decisions and verification results in the spec.

No application code, types, or UI changes are planned; responsive UI and browser verification do not apply to this skill-only change.
