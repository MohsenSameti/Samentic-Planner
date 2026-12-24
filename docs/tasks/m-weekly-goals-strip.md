# Task M — Weekly goals strip

Run after [Weekly goal storage and API](l-weekly-goals-api.md).

Use L for persistence. Ensure unpinned global goals remain manageable through the toolbar even when the strip is hidden.

## Overview
Bridge high-level strategic goals with granular daily execution by introducing a dedicated strip for 1–3 macro objectives ("Big Rocks") for the week.

## Key Changes
1. **Placement & Empty State:**
   - Positioned in a clean strip directly above the 7-day grid.
   - **Zero-Waste Empty State:** If no goals are set for the week, the banner stays completely hidden (zero vertical pixels wasted).
   - Triggered by a quiet `[ 🎯 + Weekly Goal ]` button in the navigation toolbar.
2. **Hybrid Project Model:**
   - Goals can be tagged with a project or left Global.
   - When filtering by a project in the sidebar: displays only that project's weekly goals.
   - In "All Projects" (Global View): displays up to 3 ⭐ **pinned** goals across projects.
   - At three pins, disable only the unpinned stars. Keep unpinning available.
3. **Adding & Editing Goals:**
   - Inline fast-add input (no modals): type the goal, select optional project, press `Enter`.
   - 1-click checkbox to mark completed; click text to edit inline; hover to delete.

## Decisions

- **M1** Default to the selected project, otherwise Global. Use the server’s returned pin state from L. Keep later goals unpinned and announce where to find them. Show pinned goals in All Projects and all matching goals in a project.
- **M2** The Week toolbar opens an inline list of all goals for that week, including unpinned Global goals. Show pinned first, then oldest first within each group. Trim titles to validate 1–200 characters. Enter saves, Escape cancels. Offer accessible delete confirmation. Hide the closed strip when no goals match.

## Acceptance criteria
- [ ] Top banner remains hidden when a week has no goals.
- [ ] Users can add a goal via toolbar button with inline input and `Enter` to save.
- [ ] Goals filter according to the selected project in the sidebar.
- [ ] Global View displays up to 3 starred goals, with further pinning disabled after 3.

## Verification

Follow [the testing guide](../TESTING.md) with strict, colocated tests. Run `pnpm test` and `pnpm build`. For UI changes, verify English and Persian, RTL, keyboard and touch at 360px, mobile, tablet and desktop widths. Run the applicable browser tests and record results.
