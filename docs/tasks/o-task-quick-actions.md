# Task O — Desktop task quick actions

Run after [Duplicate a task as a one-off](n-task-cloning.md).

Share action handlers with the upcoming keyboard and touch controls. Use browser-local tomorrow.

## Decisions

- **O1** Active ordinary tasks dated today or earlier move to browser-local tomorrow. Disable defer for future, undated and recurring tasks. Use Schedule for Backlog and Move for future tasks. This avoids pulling next month’s work into tomorrow.
- **O2** Toggle active and completed, including individual recurring occurrences and Backlog tasks. Keep skipped and cancelled recovery in their existing menus. Disable conflicting actions while pending.

## Acceptance criteria

- [ ] On hover and keyboard focus expose one-click defer, completion and the overflow menu with Cancel, Move and Delete where available.
- [ ] Defer eligible ordinary tasks without opening a modal. Preserve recurrence restrictions, pending guards, ordering, failure recovery and the clone action.

## Verification

Follow [the testing guide](../TESTING.md) with strict, colocated tests. Run `pnpm test` and `pnpm build`. For UI changes, verify English and Persian, RTL, keyboard and touch at 360px, mobile, tablet and desktop widths. Run the applicable browser tests and record results.
