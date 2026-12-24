# Task Y — Check navigation and sidebar fit

Run after [Task X](x-week-layout-stability.md).

Preventive check. The expanded sidebar fit the sampled default labels. Repeat with long project names, localized week ranges spanning years, large counts and both calendar systems.

## Acceptance criteria

- [ ] Verify navigation, Today, search, settings and filter controls remain reachable. Keep header actions clear of wrapping dates. Preserve full accessible names for abbreviated text.
- [ ] Open and close navigation at 1024 and 1025 px. Verify the collapsed sidebar cannot capture focus or clicks. Dismiss overlays by selection, backdrop and Escape. Preserve calendar position and return focus.
- [ ] Toggle the panel while resizing. Verify the correct filter, no stranded backdrop, no page overflow and reachable last sidebar item at short heights.

## Verification

Follow [the testing guide](../TESTING.md). Reproduce failures before fixing them. Add browser coverage for the listed checks. Preserve passing layouts. Test English and Persian at 360, 390, 820, 1024, 1025 and 1440 CSS pixels. Record measurements and any remaining limits. Run the applicable browser suite, `pnpm test` and `pnpm build`.
