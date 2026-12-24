# Task K — Weekly metric totals

Run after [Weekly metrics ledger](j-weekly-metrics-ledger.md).

Consolidate totals after the ledger is usable.

## Decisions

- **K1** Keep metrics global because existing values belong to dates. Show all properties in the ledger and WeekSummary in the same order. Remove sidebar totals. Collapsed pill shows the first two and a remaining count.
- **K2** Sum before rounding. Display up to two fractional digits with localized numbers and units. Show a dash for no numeric entries, 0 for an explicit zero and 0/7 for an unchecked habit.

## Acceptance criteria

- [ ] Remove the sidebar Weekly Totals widget. WeekSummary and the ledger share the same aggregation and units.
- [ ] Check editing, toggling habits, switching weeks, empty data and narrow layouts with the backlog panel.

## Verification

Follow [the testing guide](../TESTING.md) with strict, colocated tests. Run `pnpm test` and `pnpm build`. For UI changes, verify English and Persian, RTL, keyboard and touch at 360px, mobile, tablet and desktop widths. Run the applicable browser tests and record results.
