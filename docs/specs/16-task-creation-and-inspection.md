# Spec: Task Creation & Detail Inspection

## Goal
Streamline daily task capture by replacing mandatory modal popups with an inline quick-add input in every day column and Day View, while repurposing the existing task modal into a task inspector and deep editor triggered directly from task cards or an inline expand escape hatch.

## Current state
- Creating a task from `DayColumn` (via the `+` header button or the empty-state button) or from `DayView` opens `TaskModal` in create mode.
- Clicking a `TaskCard` body does nothing; editing requires opening the card's kebab menu (`...`) and choosing "Edit".
- `TaskModal` is a centered modal supporting title, description, project selection (defaulting to the active sidebar project or empty), and date (Gregorian or Jalali).

## What needs to change
- **New `InlineQuickAdd` component** (`frontend/src/components/common/InlineQuickAdd.vue` or under `WeekView/`):
  - Low-profile input placed at the top of the task list in `DayColumn` (Week View) and `DayView`.
  - Pressing `Enter` with non-empty trimmed text creates the task immediately on that day's date without opening a modal, clears the input, and keeps focus ready for another entry.
  - Pressing `Escape` clears the draft text and blurs the input (stopping propagation so global Escape shortcuts such as exiting Day View do not fire while cancelling an inline draft).
  - Includes a compact project selector pill (backed by a native `<select>` for accessible desktop and mobile bottom-sheet picking) and an expand button (`⤢`) to open the modal.
  - **Responsive layout:**
    - In `DayColumn` (Week View, where columns have a `176px` minimum width), render in two compact rows: Row 1 has the full-width title input and expand button (`⤢`); Row 2 has the project selector pill (`● Project ▾`).
    - In `DayView` (full-width container), render on a single row (`title input | project pill | ⤢`), wrapping gracefully on narrow viewports if needed.
  - **Project assignment & in-memory persistence:**
    - When a specific project is selected in the sidebar filter, the inline selector defaults to that project.
    - When the sidebar filter is "All Projects", the inline selector defaults initially to the first project (`projects[0]`, or unassigned if no projects exist) and remembers the user's last selected quick-add project in memory for the current session.
  - **Escape hatch to modal:**
    - Pressing `Shift + Enter` in the inline input or clicking the expand (`⤢`) button opens `TaskModal` in create mode pre-filled with the typed draft title, the day's date, and the currently selected quick-add project, and clears the inline draft.
- **`DayColumn` & `DayView` integration:**
  - Replace the modal-opening behavior of the header `+` button so clicking it focuses that day's inline quick-add input.
  - Keep the empty-state `+ Add task` button in `DayColumn` (if present) or route it to focus the inline quick-add input.
- **`TaskCard` inspection trigger:**
  - Clicking the task card's main content area opens `TaskModal` in edit/inspect mode for that task.
  - Interactive child controls (checkbox, kebab menu button, notes toggle/textarea) stop propagation so they do not trigger the inspector.
  - Retain the "Edit" option in the kebab menu.
- **`TaskModal` updates & `App.vue` wiring:**
  - Keep `TaskModal` as a centered modal (evaluated and retained over a slide-over panel for minimal layout disruption across responsive viewports).
  - Accept an optional initial title (for the `Shift + Enter` / `⤢` escape hatch) and initial project ID when opening in create mode.
  - Support direct inline task creation through `useDayActions` / `App.vue` (calling `addTask` with `{ title, description: '', projectId, date }`).
- **i18n:**
  - Add any new UI strings (e.g., quick-add placeholder, expand button accessible label, project selector aria-label) to both English and Persian locale files (`en.ts`, `fa.ts`).

## Out of scope
- Converting `TaskModal` into a right slide-over panel.
- Hashtag (`#project`) inline parsing or autocomplete popovers.
- Persisting the "All Projects" quick-add project choice in `localStorage` or the backend database across reloads.
- Changing backend API endpoints or database schemas.

## Acceptance criteria
- Users can add a task to any day column in Week View or in Day View by typing a title and pressing `Enter` without opening a modal.
- Pressing `Escape` in the inline quick-add clears the input and blurs it without triggering Day View exit.
- New inline tasks inherit the day's date and the selected project (defaulting to the active sidebar filter, or in "All Projects" defaulting to the first project and remembering the last chosen quick-add project in memory).
- Week View renders the quick-add in a two-row layout so typing space is not cramped; Day View renders it on a single row.
- Pressing `Shift + Enter` or clicking the expand (`⤢`) icon opens `TaskModal` pre-filled with the draft title, date, and selected project.
- Clicking a `TaskCard` body or choosing "Edit" from its menu opens `TaskModal` in edit mode, while clicking the checkbox, kebab menu, or notes controls does not.
- All unit, integration, and responsive UI checks pass, and `pnpm build` succeeds with strict TypeScript.

## Amendments
- **2026-11-28 (On-demand inline quick-add):** `InlineQuickAdd` is hidden by default to keep day columns and Day View uncluttered. Clicking the `+` button (or the empty-state `Add task` button in `DayColumn`) reveals and focuses `InlineQuickAdd`; pressing `Escape` or expanding to `TaskModal` (`Shift + Enter` / `⤢`) hides it again.

## Implementation Notes & Decisions
- **Decision (Modal vs Slide-Over):** Retained `TaskModal` as a centered modal rather than converting to a right slide-over panel to avoid responsive layout churn across mobile/tablet/desktop viewports.
- **Decision (Adaptive Quick-Add Layout):** `InlineQuickAdd` renders in `compact` (two-row) layout inside `DayColumn` so `176px` Week View columns retain full typing width, and `inline` (single-row) layout inside full-width `DayView`.
- **Decision (Native `<select>`-Backed Project Pill):** Layered an invisible native `<select>` over the styled project pill so desktop uses a native dropdown and mobile devices open the native bottom-sheet picker without custom popover positioning bugs.
- **Decision (In-Memory Project Memory):** `quickAddLastProjectId` is stored in `App.vue` state for the current session when `selectedProject === 'all'`, avoiding extra database/localStorage persistence while eliminating repeated project selection during multi-task capture.
- **Discovery (Style Tokens):** `style.spec.ts` enforces `--space-*` tokens for all spacing declarations (`padding`, `gap`) and `TaskModal.spec.ts` guards against undefined `--text` (using `--text-primary` instead).
