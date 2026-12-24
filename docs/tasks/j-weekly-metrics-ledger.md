# Task J — Weekly metrics ledger

Run after [Numeric and habit properties](i-property-types-and-totals.md).

Replace Week View column inputs with a collapsible matrix. Use the configured seven-day order, including Monday–Sunday when selected.

## Decisions

- **J1** Below the week grid and above WeekSummary. Start collapsed, remember the toggle during the session, hide it when no properties exist. On narrow screens use a horizontally scrollable matrix with readable day headers. Keep Day View inputs.
- **J2** Save numeric changes on blur or Enter. Escape restores the prior value. Save checkbox changes immediately. Keep failed input visible with Retry and mark affected totals as unsaved.

## Acceptance criteria

- [ ] Each cell aligns with its displayed day. Numeric inputs and one-click habit checkboxes persist and recover from failed saves.
- [ ] Show row totals at the trailing edge and a compact summary such as 33 hrs · 4/7 gym when collapsed. Preserve Day View logging.

## Verification

Follow [the testing guide](../TESTING.md) with strict, colocated tests. Run `pnpm test` and `pnpm build`. For UI changes, verify English and Persian, RTL, keyboard and touch at 360px, mobile, tablet and desktop widths. Run the applicable browser tests and record results.
