# Task U — Settings and view persistence

Run after [Global search palette](t-global-search-palette.md).

Restore preferences after loading project data. Keep backlog panel state session-only as specified in C2. Test reload and logout with a deleted project.

## Overview
Ensure user preferences and active contexts are remembered across sessions, and allow users to select their preferred landing view.

## Key Changes
1. **Project Filter Persistence:**
   - When a user filters by a project (e.g. "Work"), persist the selected project ID in storage/settings.
   - On app reload, refresh, or new session, the planner reopens with that project active.
   - If the saved project was deleted, gracefully fall back to `'all'` (All Projects).
2. **Default View Setting:**
   - Add a new user setting in the Settings panel:
     - **Default View:** `[ Week View | Day View ]`
   - If set to **Week View**: App opens to the 7-day planner (default).
   - If set to **Day View**: App opens directly to Today's focused single-day view.

## Decisions

- **U1** Extend existing server settings with default view and selected project, shared across devices using this planner. Preserve calendar and week-start settings. Old installations default to Week and All Projects.
- **U2** Restore a valid project after loading metadata, otherwise reset to All Projects. Open today’s week or today’s Day View per preference. Keep panel, drafts, temporary search overrides and old dates session-only. Changing the default affects the next launch.
- **U3** Save explicit filter changes immediately and the default view through Settings. Serialize writes and keep the latest choice. Show an unsaved warning with Retry. Project deletion clears its saved filter atomically. Logout clears in-memory state.

## Acceptance criteria
- [ ] Refreshing the browser preserves the active project filter.
- [ ] Deleting an active project resets the filter to "All Projects" without errors.
- [ ] Setting "Default View" to "Day View" causes app startup/reload to navigate directly to Today in DayView.
- [ ] Settings panel includes the Default View radio/selector.

## Verification

Follow [the testing guide](../TESTING.md) with strict, colocated tests. Run `pnpm test` and `pnpm build`. For UI changes, verify English and Persian, RTL, keyboard and touch at 360px, mobile, tablet and desktop widths. Run the applicable browser tests and record results.
