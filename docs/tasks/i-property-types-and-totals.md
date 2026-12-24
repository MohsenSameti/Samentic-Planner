# Task I — Numeric and habit properties

Run after [Day notes and journaling](h-day-notes-and-journaling.md).

Extend storage, validation, typed client contracts and property creation and editing. Preserve existing numeric values and units.

## Decisions

- **I1** Migrate existing properties to Numeric, keeping values and units. Allow changing type only before the first saved value. Habits have no unit. This protects history.
- **I2** Accept finite signed decimals for Numeric. Clearing removes the value. Zero remains a recorded value. Store habits as 1 or 0 and display missing as unchecked. Count checked days out of seven, including future days in the denominator.

## Acceptance criteria

- [ ] Clearing one numeric cell deletes only that date’s value and survives reload. Keep the type locked once a value has ever been saved, including zero. Confirm property deletion and remove only its values in the same transaction. Cancellation and failures preserve history.

- [ ] Numeric properties sum fractional and integer entries. Habits store daily checked state and count completed days out of seven.
- [ ] Test migration, invalid values, unchecked days, zeroes, reload and week boundaries. Keep current inputs usable until J.

## Verification

Follow [the testing guide](../TESTING.md) with strict, colocated tests. Run `pnpm test` and `pnpm build`. For UI changes, verify English and Persian, RTL, keyboard and touch at 360px, mobile, tablet and desktop widths. Run the applicable browser tests and record results.
