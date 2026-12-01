# Spec: Intent and task notes

## Goal
Distinguish a task's upfront intent from information gathered while working on it. Keep `Description` for initial requirements and use the existing `Task.notes` field for progress updates, results, and optional skip/cancel reasons. Task notes are edited and viewed in the task modal, not on the task card.

## Current state
- The create/edit task modal has a `Description` field but no task-notes field.
- The task card has a kebab-menu `Add Notes` action that expands an inline notes editor.
- Skip and Cancel are task-card menu actions that immediately change task status without asking for an optional reason.
- Completion is toggled directly from the task-card checkbox.

## What needs to change
- **Clarify task fields in the modal:**
  - Keep `Description` for upfront requirements and context, with concise helper text such as “What needs to be done? Add requirements or initial context.”
  - Add a `Task notes` field to the create/edit task modal, backed by the existing `Task.notes` value. Its helper text should explain that it can hold progress updates, results, and task context. Do not label this field `Outcome` or `Resolution`.
  - On create, save the entered notes or an empty string. On edit, load and save the task's current notes without losing text.
- **Keep notes out of task cards:**
  - Remove the card's `Add Notes` kebab-menu item, inline textarea, save-status UI associated with card notes, and any note preview or indicator on the card.
  - Do not otherwise change task-card layout to display notes. The card's existing task inspection/edit interaction continues to open the modal, where notes can be viewed and edited.
- **Use a separate reason dialog for Skip and Cancel:**
  - Choosing `Skip` or `Cancel` from a task-card menu opens a separate confirmation dialog, not the task modal. Identify the task in the dialog and ask for an optional reason.
  - Offer `Duplicate`, `Blocked`, and `No longer needed` as quick-choice chips, plus a custom-text field. Selecting a chip fills the editable field but does not submit automatically; users may edit or clear it.
  - Provide distinct dismissal and confirmation actions, such as `Back` and `Skip task` / `Cancel task`. Confirming with no reason still performs the status change. Dismissing with Back, Escape, or outside click leaves the status unchanged.
  - Keep existing status rules: `Unskip` and `Restore` remain direct actions; cancelled tasks cannot be skipped without first being restored.
- **Append lifecycle reasons safely:**
  - If a non-empty reason is submitted, append it to the latest existing `Task.notes` value with a new line and an explicit label: `Skip reason: <reason>` or `Cancellation reason: <reason>`.
  - Preserve all existing note text exactly; do not replace notes, add timestamps, or introduce another field or database migration.
  - If no reason is submitted, perform the status change without changing notes. A dismissed dialog changes neither status nor notes.
  - If the save fails, keep the dialog and entered reason available for retry; do not report the status or reason as successfully saved.
- **Completion and ordinary progress notes:**
  - Keep the checkbox completion toggle immediate; do not add a completion dialog or a task-card note action.
  - A user who wants to record progress or a completion result opens the task modal and writes it in `Task notes`. Helper text should make clear that notes are not limited to post-completion outcomes.
- **Accessibility, responsiveness, and localization:**
  - The reason dialog must support keyboard navigation, visible focus, sensible focus on open, focus restoration on close, and Escape handling that does not trigger Day View navigation.
  - Ensure the dialog, chips, custom text, and modal notes field fit at mobile (≥360 px), tablet, and desktop widths, including Persian/RTL layout, without horizontal overflow.
  - Add all new field labels, helper text, dialog copy, chip labels, button labels, and accessible names to both English and Persian message catalogs.
- **Tests:** Add or update component, integration, API/backend, and browser tests for modal note creation/editing, reason selection/custom entry/dismissal, persistence and preservation of existing notes, status transitions, failure/retry behavior, responsive interaction, and removal of card-based notes.

## Out of scope
- Adding a separate outcome, resolution, reflection, or activity-history field to the database/API.
- Displaying notes, note previews, indicators, or a note editor on task cards.
- Automatically migrating or reformatting existing task notes.
- Adding timestamps, authors, per-entry editing, or a full chronological activity log.
- Changing task status meanings or existing transitions beyond interposing the optional-reason dialog before Skip and Cancel.
- Redesigning day notes, week notes, or project notes.

## Acceptance criteria
- The create/edit task modal distinguishes `Description` (upfront intent) from `Task notes` (progress, results, and other context), and reads/writes notes through the existing task field.
- Creating a task with no notes stores an empty notes value; creating or editing with notes persists the entered text.
- Task cards show no task-note text, preview, indicator, inline editor, or `Add Notes` menu action. Opening a task still provides access to its notes in the modal.
- Choosing Skip or Cancel opens a separate optional-reason dialog with the three quick choices and editable custom text; choosing a chip does not submit automatically.
- Confirming Skip or Cancel with a reason appends a correctly labelled line while preserving existing notes; confirming without a reason changes status only.
- Back, Escape, or outside dismissal leaves task status and notes unchanged. `Unskip` and `Restore` remain direct actions, and cancelled tasks cannot be skipped directly.
- Completion remains immediate through the checkbox; progress or completion notes are entered only in the task modal.
- Failed reason/status saves leave the dialog text available for retry and do not show a false successful state.
- English and Persian strings are present, keyboard interaction and focus management work, and UI fits at mobile (≥360 px), tablet, and desktop sizes without horizontal overflow.
- Retry recognition must not infer an applied request from a notes suffix, including labels embedded inline or on a new line within another reason. For both Skip and Cancel, a different reason returns 409 and leaves the saved task unchanged. Exact retries may succeed only while the store retains evidence of the applied reason and its unchanged saved notes; edits and server restarts invalidate that evidence.
- Strict TypeScript checks, relevant frontend/backend/browser tests, `pnpm test`, and `pnpm build` pass with no focused or skipped tests.

## Implementation Notes & Decisions
- Lifecycle reasons use `PUT /api/tasks/:id/status` with a transient reason in the request. The store reads current notes and updates status/notes in one SQLite transaction; the task schema and database require no migration.
- Existing note whitespace is preserved exactly. Whitespace-only reasons leave notes unchanged; non-empty custom reasons retain their entered text and use the fixed `Skip reason:` or `Cancellation reason:` label.
- Repeated requests for an already-applied transition do not append a duplicate reason. A competing transition with a different reason returns a conflict so the dialog cannot claim an unsaved reason succeeded. Retry evidence records the exact reason, resulting notes, status, and update time in memory after commit; ordinary task writes and deletion invalidate it. Notes text is never parsed as retry evidence, since even newline-prefixed labels may be embedded in custom reasons. After a server restart or evidence invalidation, nonempty reasons on an already transitioned task conservatively return 409.
- App owns the dialog and routes both week/day task actions through it. The card focuses its persistent menu trigger before opening the dialog, allowing the shared Modal to restore focus after its teleported menu disappears.
- The dialog keeps its draft on failure and prevents repeat submission or dismissal while a save is in flight. Description and Task notes have separate labels and accessible helper text in the task editor.
- Browser coverage uses real API writes to create a competing update and a rejected save, then retries against the real backend. It also checks Persian/RTL controls at the configured viewport and at 360px.
- Browser testing exposed an existing outside-dismissal focus race in the shared Modal: the mousedown default action stole focus after restoration. Preventing that default action preserves restored focus; the browser reason-dialog scenario verifies Back, Escape, and outside dismissal.
- Initial feature verification: `pnpm test` passed (168 backend and 1,058 frontend tests); `pnpm build` and strict browser-test type checking passed. All 33 browser tests passed across mobile, tablet, and desktop.
- Retry-collision review fix: six API regression cases failed before the fix; all 51 API tests pass afterward, including inline/multiline suffix collisions for both statuses, exact retries, missing retry evidence, and invalidation after edits. `pnpm test` passes (174 backend and 1,058 frontend tests), and `pnpm build` passes with strict backend/frontend type checking. No browser tests or UI changed in this review fix; the 33 browser results above are from the initial feature verification.
