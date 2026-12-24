# Task L — Weekly goal storage and API

Run after [Weekly metric totals](k-weekly-metrics-summary.md).

Add typed persistence and authenticated operations for weekly goals with optional project, title, completion and pin state.

## Decisions

- **L1** Allow unlimited goals and at most three pins per week across projects, enforced on the server. Completed goals retain their pins until unpinned. This keeps completed priorities visible.
- **L2** Key goals by the exact displayed week-start date like week notes. Changing week start leaves old records under their original key, accessible by restoring that setting. Deleting a project makes its goals Global and preserves pins.

## Acceptance criteria

- [ ] Trim titles on create and edit. Reject empty titles and titles over 200 characters. In one transaction, auto-pin a newly created goal if a slot remains. When two creates compete for the third pin, save both goals and pin only one. Return the actual pin state. Reject explicit pin requests over the limit without changing other goals.

- [ ] Create, edit, complete, delete and pin goals independently by displayed week. Deleting a project preserves its goals as Global.
- [ ] Enforce at most three pins across all projects per week, including concurrent requests. Test pin replacement after unpinning and week isolation.

## Verification

Follow [the testing guide](../TESTING.md) with strict, colocated tests. Run `pnpm test` and `pnpm build`. For UI changes, verify English and Persian, RTL, keyboard and touch at 360px, mobile, tablet and desktop widths. Run the applicable browser tests and record results.
