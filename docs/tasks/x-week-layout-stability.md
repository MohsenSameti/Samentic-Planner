# Task X — Check week layout under changing content

Run after [Task W](w-mixed-direction-content.md).

Preventive check. Compare the same week with and without rollover, notes, cancelled counts, goals, ledger and Backlog. Include an empty day beside a busy day.

## Acceptance criteria

- [ ] Keep column widths and header baselines stable. A prompt can occupy the affected day below its header. Adding badges or hover actions must not shift neighboring columns or overlap task titles.
- [ ] Keep ledger cells aligned with the corresponding day when expanded and scrolled in either direction. Confine horizontal scrolling to the intended board or matrix. Keep the first and last dates reachable.
- [ ] Exercise long labels and counts 0, 9, 10 and 100. Verify wrapping cards, virtualized scrolling, drag targets and visible focus after resizing.

## Verification

Follow [the testing guide](../TESTING.md). Reproduce failures before fixing them. Add browser coverage for the listed checks. Preserve passing layouts. Test English and Persian at 360, 390, 820, 1024, 1025 and 1440 CSS pixels. Record measurements and any remaining limits. Run the applicable browser suite, `pnpm test` and `pnpm build`.
