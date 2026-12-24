# Task Z — Check dialogs and menus at viewport edges

Run after [Task Y](y-navigation-and-sidebar-fit.md).

Preventive check. Open task, date, recurrence, clone and settings editors, search, shortcuts and card menus near every viewport edge. Include 360×640 and 640×360 with a reduced visible height for the keyboard.

## Acceptance criteria

- [ ] Long translated text and inline errors must wrap without hiding Save, Cancel, Retry or focused fields. Allow internal scrolling and keep actions reachable at 200% zoom.
- [ ] Verify menus and pickers reposition inside the viewport, clear sticky bars and remain usable after scrolling. Escape dismisses one layer and restores focus without underlying navigation.
- [ ] Exercise keyboard and touch with pending, failed and successful saves. Verify no duplicate action, lost draft, clipped feedback or background interaction.

## Verification

Follow [the testing guide](../TESTING.md). Reproduce failures before fixing them. Add browser coverage for the listed checks. Preserve passing layouts. Test English and Persian at 360, 390, 820, 1024, 1025 and 1440 CSS pixels. Record measurements and any remaining limits. Run the applicable browser suite, `pnpm test` and `pnpm build`.
