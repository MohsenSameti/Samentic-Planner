---
name: spec-then-plan
description: Use this skill for EVERY task in a project — new features, refactors, bug fixes, migrations, multi-file changes, and even small or seemingly trivial edits.
---

# Spec Then Plan

A two-gate workflow for project work: **spec first, plan second, code third.** Never skip straight to implementation on anything but trivial changes — a bad spec caught early is cheap; a bad implementation caught late is expensive.

## No exceptions for small tasks

Every task gets a spec — including a one-line fix or a tiny config change. The spec can be very short (even 3-4 lines total) when the task is small, but the step itself is never skipped. Do not decide a task is "too trivial to need a spec." If the user explicitly says to skip it for a given request (see "Edge cases" below), that's their call to make, not a default you apply on your own.

## The two gates

```
Task request
     │
     ▼
┌─────────────┐   write spec to docs/specs/
│   1. SPEC   │──►user must approve or revise
└─────────────┘
     │ approved
     ▼
┌─────────────┐   write plan to docs/plans/
│  2. PLAN    │──►phased task list + verification
└─────────────┘
     │ approved
     ▼
Implementation & Verification
     │ complete
     ▼
Report / Notes in Spec
```

Do not begin implementation until Gate 1 (spec approval) and Gate 2 (plan approval) have passed.

---

## Step 0: Understanding & Clarification

Before drafting the spec, ensure all ambiguities and core decisions are resolved.

1. **Must-Ask Questions (Critical Blockers):**
   - Ask questions one at a time until all critical requirements are clear.
   - NEVER ask multipart questions; break them into single consecutive questions.
   - For every question, state your suggested option with a short reason why.
   - Sacrifice grammar for conciseness to keep interactions quick.

2. **Minor Implementation Questions (Assumptions & Defaults):**
   - Once core requirements are understood, collect any minor technical or UI assumptions into **one batched list** (up to 10 at a time).
   - For each item, state the decision, your recommended default, and a one-sentence rationale.
   - Provide an approval shortcut at the end:  
     *e.g. "Reply 'All good' to accept all defaults, or specify number(s) to override (e.g., 'Change #2 to X')."*

---

## Branch Naming & Issue Numbers

Every task should be tracked with a sequential issue number so specs and branches can be read in chronological order:

1. **Find Next Issue Number:**
   - There will always be at least one spec in `docs/specs/`.
   - Scan existing files in `docs/specs/` for the highest leading number before the first dash (e.g., `15-jalali-calendar-overflow-mobile.md` $\rightarrow$ highest is 15).
   - Next number is `highest + 1` (e.g., `16`).

2. **Branch Creation:**
   - If not already on a numbered branch, create and switch to a new branch:
     ```bash
     git checkout -b <number>-<task-slug>
     ```
     *(task slug must be kebab-case, e.g., `16-fix-task-ordering`)*
   - If already on a numbered branch, use that branch's number for the spec and plan files.

---

## Step 1: Write the Spec (Gate 1)

Write the spec file to `docs/specs/<number>-<task-slug>.md`. The spec explains the task and requirements without code blocks.

### Spec Template

```markdown
# Spec: <short task name>

## Goal
One or two sentences: what outcome this task achieves and why it's needed.

## Current state
What exists today that's relevant. Keep this brief.

## What needs to change
The concrete list of changes required. Be specific about files, components,
endpoints, schemas, or behaviors.
- ...
- ...

## Out of scope
Things that might look related but this task will NOT do. Sets expectations
and prevents scope creep.

## Acceptance criteria
Checkable, objective conditions of satisfaction.
```

Keep it tight. For genuinely tiny tasks, 3-10 lines total covering Goal, What needs to change, and Acceptance criteria is sufficient.

### Present Spec and Pause
Write the file, output its file link and a concise summary to the user, and pause:
> *"I have written the spec to [docs/specs/<number>-<task-slug>.md](...). Please review and let me know if this looks good or if anything should change before I create the plan."*

Do not proceed to write the plan until the user approves the spec.

---

## Step 2: Write the Implementation Plan (Gate 2)

Once the spec is approved, break the work into an ordered, phased task list and save it to `docs/plans/<number>-<task-slug>.md` (note: `docs/plans/` is gitignored).

### Plan Template

```markdown
# Implementation Plan: <short task name>
(references Spec: docs/specs/<number>-<task-slug>.md)

## Phase 1: <name — smallest independently-valuable slice>
- [ ] Task 1
- [ ] Task 2
Why this phase is first / what it unblocks.

## Phase 2: <name>
- [ ] Task 1
- [ ] Task 2

## Phase N: Verification & Quality Checks
- [ ] Responsive design check (mobile, tablet, desktop layouts)
- [ ] TypeScript strictness check (no implicit `any`, type check passes)
- [ ] Run test suite per `docs/TESTING.md`
- [ ] Project build check (`npm run build`)
```

Guidance:
- Order phases by dependency, leaving the project in a working state at each step.
- Include the **Verification & Quality Checks** phase to ensure compliance with project rules (`AGENTS.md` and `docs/TESTING.md`).

### Present Plan and Pause
Write the plan file, present the phases and file link to the user, and pause:
> *"Implementation plan saved to [docs/plans/<number>-<task-slug>.md](...). Ready to proceed with Phase 1, or would you like any adjustments?"*

Do not begin writing code until the user confirms the plan.

---

## Step 3: Execution, Drift & Spec Invalidation

1. **Live Checklist:** As tasks and phases complete, check them off in `docs/plans/<number>-<task-slug>.md` (`- [x]`).
2. **Plan Drift / Discovery:** If technical discoveries require reordering or adding tasks during implementation, update the plan file and notify the user before deviating.
3. **Spec Invalidation (When the Spec is Wrong):**
   - If an assumption or requirement in the spec turns out to be unworkable or incorrect during implementation, **pause immediately** — never silently contradict the spec.
   - Explain the discovery and propose the revised approach to the user.
   - Once agreed, add an `## Amendments` section directly to the spec file in `docs/specs/` documenting what changed and why.
   - Update the plan file accordingly and proceed.

---

## Step 4: Verification & Persistent Report

Once all implementation phases are complete:

1. **Run Verification:** Execute all verification tasks (responsive testing, strict typing, tests per `docs/TESTING.md`, and project build).
2. **Post-Implementation Report:** Because `docs/plans/` is gitignored, append an `## Implementation Notes & Decisions` section to the bottom of the spec in `docs/specs/<number>-<task-slug>.md`:
   ```markdown
   ## Implementation Notes & Decisions
   *(Document key technical decisions, trade-offs, and discoveries made during implementation. Do not repeat what is already in the spec body.)*
   - **Decision:** ...
   - **Discovery:** ...
   ```
   This ensures critical architectural context and rationale survive permanently in git history alongside the spec.

---

## Edge Cases

- **Small or seemingly obvious tasks:** Still write a spec — keep it short (3-10 lines).
- **User explicitly says to skip planning for this request:** State your understanding in 1-2 sentences to catch any immediate misunderstandings, then proceed. This is a one-off exception per request, not a standing default.
- **Mid-task scope change from user:** Pause, note that it expands scope, and ask whether to fold it into an amended spec/plan or make it a follow-up task.
- **No project directory:** Keep the spec and plan directly in the conversation context.
