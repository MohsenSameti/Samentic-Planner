# Task V — Align day headers across month boundaries

Run after [Task U](u-settings-and-view-persistence.md).

Open the week containing 2 September 2026. In the existing Chromium build the extra month block in DayColumn raised the 1 September header to 85 px versus 65 px at 1440 and 1025 and 69 px at 390 and 360. Compare a week without a boundary too.

## Acceptance criteria

- [ ] Keep weekday on line one and localized date on line two. On a month boundary replace the ordinary number with the compact day and month label. Avoid duplicate numbers and a third line. Preserve the full accessible date and visible month context.
- [ ] After fonts settle, measure all seven header bottoms and task-list starts on an otherwise identical empty board. Each row varies by at most 1 CSS pixel. Adding a note indicator, changing Today or switching weeks preserves alignment.
- [ ] Check Gregorian September and January, Jalali Farvardin and a long month name, both languages, first and middle columns, sidebar and panel toggles. Keep Open day, Add and note controls visible, operable and separate.

## Verification

Follow [the testing guide](../TESTING.md). Reproduce failures before fixing them. Add browser coverage for the listed checks. Preserve passing layouts. Test English and Persian at 360, 390, 820, 1024, 1025 and 1440 CSS pixels. Record measurements and any remaining limits. Run the applicable browser suite, `pnpm test` and `pnpm build`.
