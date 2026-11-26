---
name: git-commit
description: >-
  How to write git commit messages in this repo. Use whenever staging and
  committing changes: after completing implementation phases, adding a fix, or
  making meta/AI changes. Covers message format, type tokens, issue-number
  prefixes, and multi-commit branch conventions.
---

# Git Commit Convention

This repo follows a lightweight, structured commit format. Every commit must
conform to this convention.

---

## ⚠️ Commits on Master Require User Confirmation

Before committing on `master`, show the user the staged diff summary
(`git diff --cached --stat`) and proposed message and wait for explicit
confirmation. Only commit after they say yes (or equivalent).

On feature branches, no confirmation is needed — commit directly.

---

## Format

```
[#<issue>] <type>: <description>
```

- **`#<issue>`** — Issue number extracted from the current branch name (e.g.
  branch `13-improve-ui` → `#13`). Run `git branch --show-current` to get it.
  - **Omit when on `master` branch** — master commits use type only.
  - **Non-numbered non-`master` branch** — if the current branch is not
    `master` and does not start with `<number>-`, **call it out to the user**
    before committing (ask whether to switch to a numbered branch or omit the
    issue prefix).
- **`<type>`** — One of the tokens below.
- **`<description>`** — Start lowercase, no trailing period. Keep it short and direct.

### On a feature branch

```
#16 feat: add notification bell to toolbar
#16 fix: badge count off by one
```

### On master (no issue number)

```
feat: add git-commit skill
refactor: improve toolbar component structure
ai: update AGENTS.md
```

---

## Type Tokens

| Token | When to use |
|---|---|
| `feat` | Adds something new that didn't exist — a UI component, endpoint, behavior, config option |
| `fix` | Corrects something broken or wrong — a bug, a visual glitch, a logic error |
| `refactor` | Changes code structure/organization without touching behavior — extracting a component, renaming, restructuring a store |
| `style` | Intentional UI rework — redesigns, spacing overhauls, layout changes, visual or interaction improvements where nothing new is added and nothing was broken |
| `doc` | Touches only documentation files — specs, READMEs, comments, plans |
| `ai` | Adds or changes agent tooling — skills, rules, `AGENTS.md`, AI config files |
| `chore` | Maintenance that doesn't affect runtime — deps, build scripts, CI config, `.gitignore` |
| `test` | Adds or modifies tests only, no production code |
| `perf` | Performance improvements — lazy loading, memoization, reducing re-renders, query optimization. Nothing new added, nothing broken, but measurably faster |
| `revert` | Undoes a previous commit — use format `revert: <original message>` |

---

## Sub-numbering (Multi-item Branches)

When a branch tackles many distinct sub-tasks, prefix the description with
`<section>.<item>` so the git log tells a coherent story at a glance.

Sections usually map to **plan phases**. Items are individual changes within
that phase.

```
#13 fix: 1.1 date-scoped Day View drafts        ← section 1: Draft bugs
#13 fix: 1.2 modal Escape isolation
#13 fix: 1.3 reset task creation drafts
#13 feat: 2.1 project edit entry point          ← section 2: Edit entry points
#13 feat: 2.2 property edit entry point
#13 feat: 3.1 keyboard-operable task action menu  ← section 3: Accessibility
#13 feat: 3.2 task checkbox accessible name
```

**When to use it:** Only when a branch has 4+ commits covering distinct
sub-tasks. For ≤3 commits, skip — sub-numbers add noise without benefit.

---

## Rules

- **Confirm with user before committing on `master`** — show `git diff --cached --stat`
  and the proposed message, then wait for approval. Feature branch commits
  need no confirmation.
- **No issue number on `master`** — use type-only format on the master branch.
- **Call out non-numbered non-`master` branches** — if the current branch is
  neither `master` nor `<number>-...`, stop and ask the user before committing.
- **Start descriptions lowercase** — keep descriptions lowercase, except for
  proper nouns, acronyms, or filenames (e.g. `AGENTS.md`, `Day View`, `Escape`).
- **Never** add a trailing period.

---

## Examples

```bash
# Feature branch commits
git commit -m "#16 doc: add spec"
git commit -m "#16 feat: add notification bell to toolbar"
git commit -m "#16 fix: notification badge count off by one"

# Multi-item branch with section numbers
git commit -m "#16 feat: 1.1 notification store and polling"
git commit -m "#16 feat: 1.2 bell icon with unread count"
git commit -m "#16 fix: 2.1 dismiss on outside click"

# Master branch (no issue number)
git commit -m "ai: add git-commit skill"
git commit -m "refactor: improve toolbar component structure"
git commit -m "chore: update dependencies"
```
