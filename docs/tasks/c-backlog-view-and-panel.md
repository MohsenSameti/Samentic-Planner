# Task C — Backlog view and panel

Run after [Backlog loading and recovery](b-backlog-loading-and-recovery.md).

Build the view, navigation and lifecycle actions. D adds capture and scheduling. E adds drag and priority controls.

## Decisions

- **C1** Add a dedicated sidebar view everywhere and an optional side panel alongside Week View above 1024px. Close the panel on narrower screens. This keeps both drag targets visible on desktop.
- **C2** Keep the filter, calendar position and capture draft while switching views. Back returns to the prior calendar. Reload clears drafts and closes the panel. U controls startup.

## Entry points, navigation, and responsive layout
- Use the single name **Backlog**, localized into Persian; do not create separate Someday, Parking Lot, and Backlog collections.
- Treat selected project and selected view as independent state. Selecting Backlog retains the active project filter. Changing project while in Backlog keeps that view. Returning to calendar restores the prior week/day and focused date, including weeks other than today.
- In the dedicated view, show a Backlog heading, active count, capture control, primary task list, cancelled tray, and **Back to calendar** action. Do not show date-navigation arrows, week metrics, or day/week notes as if they described undated work.
- On desktop Week View, expose an explicitly labeled panel toggle so backlog and calendar columns can be used together. Opening/closing it does not change dates or project filter. Day View can use the dedicated Backlog entry and explicit schedule/unschedule actions; a second Day View side panel is not required.
- Use existing layout breakpoints: simultaneous panel/board only at the desktop breakpoint where the board remains usable. On mobile/tablet, the Backlog entry or panel toggle opens the dedicated view, not an overlay that obscures the only drop target. On resize to a compact layout, close the panel without navigating away from the calendar or moving data; the entry remains available.
- Preserve the existing mobile sidebar/backdrop behavior: selecting a view closes the navigation overlay, and all task actions remain reachable afterward. Long titles, many projects, expanded cancelled content, and long lists must fit at 360px, standard mobile, tablet, desktop, and RTL.
- Escape closes the topmost menu/dialog first. With none open, Escape from the dedicated backlog returns to its calendar context; closing a desktop panel returns focus to its toggle. Provide an explicit Back action for touch users. Do not fire day-view Escape navigation underneath an open backlog dialog.
- While in dedicated Backlog, Header Today is an explicit jump to today's Week View. In calendar views it retains existing behavior. This does not alter the rule that scheduling itself preserves context.
- Do not persist view/panel state, scroll position, or task drafts across reload. Switching view within a session must not clear an unsaved capture draft.

- Undated tasks can use existing Complete/mark incomplete, Skip/Unskip, Cancel/Restore, Edit, and confirmed Delete actions. Preserve existing valid/invalid status transitions and optional reason-to-notes behavior; being undated does not introduce new cross-status transitions.
- Backlog primary content follows active → completed → skipped; cancelled rows are reachable in a collapsed cancelled tray with its own count, including when no primary tasks remain. Show **No backlog tasks** only when no undated rows exist for the filter; use a distinct no-active-work message when history remains.
- Reactivating an undated task appends it to the backlog's active group. Completing, skipping, or cancelling never assigns a date. Do not format null as a task date or as today's date in reason/history UI; timestamps for lifecycle-note entries continue to use existing rules.
- Confirmed deletion removes the ordinary row permanently, including its notes, without creating a recurrence exception. Cancelling deletion preserves the row and its location. Do not add archive/clear-all/bulk-delete semantics.

- Backlog list, cancelled tray, empty state, and active badge respect the selected project. All Tasks includes projectless undated rows. Selecting a project does not materialize recurrence or create separate backlog copies/orders.
- Changing a task's project in a filtered backlog may remove it from that filtered list, but never deletes it or changes its date/status/order. The all-project view must reveal it at the persisted position.
- Deleting a project detaches undated tasks to No project, just as dated tasks are detached; preserve all lifecycle states and notes. Project-deletion confirmation includes undated rows of every status through the existing all-status count. Reconcile selected-project fallback, quick-add project, cache contents, and counts after deletion.

- Add every new label, count/plural form, no-date/scheduling explanation, disabled-recurrence reason, empty/loading/error/retry message, and live announcement to English and Persian catalogs. Use logical layout properties and localized date formatting; do not speak raw null or sentinel strings.

## Acceptance criteria

- [ ] Sidebar navigation and desktop panel retain project and calendar context. Compact layouts, Escape, Today and focus restoration work.
- [ ] Show loading, retry, filtered counts, empty and history states, virtualized lists and the cancelled tray.
- [ ] Lifecycle actions preserve notes and undated placement. Check project deletion and session reset.

## Verification

Follow [the testing guide](../TESTING.md) with strict, colocated tests. Run `pnpm test` and `pnpm build`. For UI changes, verify English and Persian, RTL, keyboard and touch at 360px, mobile, tablet and desktop widths. Run the applicable browser tests and record results.
