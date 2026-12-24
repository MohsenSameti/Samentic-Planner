# Task F — Rollover eligibility and batch moves

Run after [Backlog drag and priority](e-backlog-drag-and-priority.md).

Query persisted history through the authenticated API. The cached week cannot establish eligibility. Accept the browser-local today and project scope.

## Decisions

- **F1** Include all earlier active dated one-offs in the selected project scope. All Projects includes projectless tasks. Exclude undated and recurring rows. Read persisted history without generating occurrences.
- **F2** Submit the displayed IDs, local day and filter. Recheck eligibility in one transaction. Skip stale IDs, leave newly eligible tasks for the next prompt, and append valid rows in old date then priority order. Return moved and skipped IDs. Roll back all writes on database failure.

## Acceptance criteria

- [ ] Return the ordered eligible IDs even for a collapsed prompt. Count the same snapshot. Reject invalid days and scope mismatches, deduplicate submitted IDs, and treat already moved IDs as skipped on retry.

- [ ] Only active dated one-offs strictly before today qualify. Test prior weeks, project filters, undated rows, recurring occurrences and all inactive statuses.
- [ ] Recheck eligibility on write. Append eligible tasks after today’s active group in prior date and active order, following spec 20.
- [ ] Return accurate outcomes on failure. Test stale eligibility, retries and preservation of unrelated rows.

## Verification

Follow [the testing guide](../TESTING.md) with strict, colocated tests. Run `pnpm test` and `pnpm build`. For UI changes, verify English and Persian, RTL, keyboard and touch at 360px, mobile, tablet and desktop widths. Run the applicable browser tests and record results.
