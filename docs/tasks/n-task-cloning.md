# Task N — Duplicate a task as a one-off

Run after [Weekly goals strip](m-weekly-goals-strip.md).

For undated sources default the new task to null. Allow scheduling explicitly. Verify that undated clones append to the active backlog without changing the source.

## Overview
Make it easy to create a new task from an existing task without moving or changing the original. This is especially useful for recurring tasks, whose scheduled occurrences cannot be moved to another date.

## Key Changes

1. **Clone action:**
   - Add a `Duplicate as one-off` action to the task actions menu and task details/editor flow.
   - Make the action available for recurring tasks and ordinary task instances.
   - Do not offer date-moving controls for recurring tasks; cloning is the supported way to place equivalent work on another date.

2. **Clone editor:**
   - Open the existing task editor with the source task's title, description, project, and selected target date prefilled.
   - Default the target date to the source task's date, while allowing the user to choose another date.
   - Set recurrence to `Does not repeat` for every clone.
   - Leave progress/lifecycle notes empty by default.
   - Create the clone as a new active task; do not copy the source task's completed, skipped, or cancelled status.

3. **Source-task safety:**
   - Cloning never changes the source task, its recurrence series, its status, its notes, or its active-task order.
   - Cloning a recurring occurrence creates an independent one-off task and does not add it to the recurrence series.
   - The source task remains on its original date.

4. **Ordering and project behavior:**
   - Persist the new task through the normal task-creation API.
   - Append to the destination’s active group, including Backlog for a null date.
   - Preserve the source task's project, including when the user currently has a different project filter active.

5. **Localization and responsive behavior:**
   - Add the action label, editor copy, confirmation/success feedback, accessible names, and failure messages to the English and Persian catalogs.
   - Ensure the action and clone editor work at mobile (≥360px), tablet, and desktop widths, including RTL layouts.

## Decisions

- **N1** Use the saved title, description, project and date, including null. Let users edit those fields. Always create an active one-off with empty lifecycle notes, a new ID and bottom priority. Disable duplication while the source has unsaved edits.
- **N2** Keep the current context. Offer View task to reveal the new item even if another filter hides it. On an uncertain save, reconcile before another create.

## Acceptance criteria

- [ ] Before S exists, reveal the destination using the calendar or Backlog and temporarily clear a conflicting filter. S reuses this behavior.

- [ ] A user can open `Duplicate as one-off` from a task's actions and create a new task without changing the source task.
- [ ] The clone editor pre-fills the source title, description, project, and date, and allows the target date to be changed.
- [ ] Every clone is an independent active task with no recurrence and empty progress/lifecycle notes by default.
- [ ] Cloning a recurring task leaves the recurrence series and source occurrence unchanged.
- [ ] Verify after reload that dated and undated clones have new IDs and append to the selected day or Backlog respectively.
- [ ] The source project is the default even under a different filter. An explicit project edit affects only the clone.
- [ ] Recurring task date-moving actions remain unavailable; cloning is available instead.
- [ ] English and Persian labels, accessible names, feedback, and RTL layouts are covered.
- [ ] Strict TypeScript, component/integration/API tests, and browser tests cover source preservation, recurring-task cloning, target-date changes, ordering, project preservation, failures, and responsive layouts.

## Verification

Follow [the testing guide](../TESTING.md) with strict, colocated tests. Run `pnpm test` and `pnpm build`. For UI changes, verify English and Persian, RTL, keyboard and touch at 360px, mobile, tablet and desktop widths. Run the applicable browser tests and record results.
