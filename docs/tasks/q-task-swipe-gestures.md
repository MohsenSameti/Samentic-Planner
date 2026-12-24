# Task Q — Touch swipe actions

Run after [Keyboard navigation and shortcuts](p-keyboard-navigation.md).

Reuse O on touch devices. Preserve scrolling, tapping, drag behavior and accessible button alternatives.

## Decisions

- **Q1** On one-finger touch release, require at least 64 CSS pixels horizontally and twice the vertical travel. Right completes an active task and left invokes O1 in both languages. Ignore controls, scrolling, cancelled touches and additional fingers. Suppress the resulting click after a successful gesture.

## Acceptance criteria

- [ ] Swipe right completes and swipe left defers eligible tasks to tomorrow. Recurring occurrences cannot be deferred.
- [ ] Test short, cancelled, vertical and repeated gestures, failed saves and touch layouts in both languages.

## Verification

Follow [the testing guide](../TESTING.md) with strict, colocated tests. Run `pnpm test` and `pnpm build`. For UI changes, verify English and Persian, RTL, keyboard and touch at 360px, mobile, tablet and desktop widths. Run the applicable browser tests and record results.
