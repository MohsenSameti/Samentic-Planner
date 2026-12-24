# Task P — Keyboard navigation and shortcuts

Run after [Desktop task quick actions](o-task-quick-actions.md).

Centralize keyboard handling so search can register its triggers later. Respect editors, text inputs, menus, dialogs and native control keys.

## Decisions

- **P1** J goes earlier and K later. Left goes earlier in English and later in RTL, following the visible layout. Step one week or day in the current calendar view. Backlog ignores date stepping. T uses Today. N opens today’s Day View and focuses quick-add, keeping the filter and drafts.
- **P2** Require card focus for D and Space. Ignore typing, composition, controls, open menus, dialogs, drag, held-key repeats and unrelated modifiers. Allow Shift for ?. Escape closes one layer and restores focus.

## Acceptance criteria

- [ ] Use the physical T, N, D, J and K key positions in both English and Persian keyboard layouts. Fall back to the letter when the physical code is unavailable. Keep typing and composition unaffected. Test a Persian keyboard with English UI and the reverse.

- [ ] T jumps to today. Left/right and J/K step by week or focused day. N focuses today’s quick-add even from another view.
- [ ] D defers and Space toggles completion on eligible focused tasks using O. Test backlog focus and recurring restrictions.
- [ ] ? opens an accessible shortcut reference. Escape dismisses only the top layer and restores focus.

## Verification

Follow [the testing guide](../TESTING.md) with strict, colocated tests. Run `pnpm test` and `pnpm build`. For UI changes, verify English and Persian, RTL, keyboard and touch at 360px, mobile, tablet and desktop widths. Run the applicable browser tests and record results.
