# Spec: Cancelled Tasks Tray

## Goal
Keep cancelled tasks out of each day's primary task list while retaining a compact, recoverable record in both Week View and Day View.

## Current state
Cancelled tasks are currently included at the end of each day's sorted cards. Their cards disable the normal editor entry point; cancellation reasons are stored in task notes.

## What needs to change
- Split cancelled tasks from active, completed, and skipped tasks in both views, showing them in a per-day, collapsed-by-default tray only when at least one exists.
- Render muted cancelled cards with Restore and confirmed Delete actions, plus a clear route to the existing task editor; do not show note previews or inline notes on those cards.
- Keep tray expansion ephemeral and within the owning view's scroll, and preserve existing restore placement/status behavior.
- Add accessible English and Persian labels and ensure responsive LTR/RTL layouts, including a direction-aware restore affordance.
- Cover tray visibility, expansion, editor access, restore/delete, localization, and responsive behavior with component, integration, and browser tests.

## Out of scope
Changing task status semantics, storing cancellation reasons separately, persisting tray state, or implementing Task 03.2's reordering behavior.

## Acceptance criteria
- Cancelled tasks are absent from the primary task list and appear in a collapsed per-day tray when present in Week View and Day View.
- Tray cards provide Restore, confirmed Delete, and task-editor access, but no cancellation reason, note preview, or inline notes editor.
- Delete opens a confirmation dialog before permanently removing a task; cancelling the dialog keeps the task.
- Restore uses existing behavior; the tray adds no nested scrollbar and its state is not persisted.
- Days with more than 50 primary tasks retain access to active, completed, and skipped cards when the tray expands; virtualized rows and tray cards use the same scroll owner, including when inline quick-add is open.
- English and Persian interfaces work at mobile (360px and above), tablet, and desktop sizes in LTR and RTL.
- Relevant component, integration, and browser coverage passes, as do strict type checks, `pnpm test`, and `pnpm build`.

## Amendments
- **Task deletion confirmation:** The brief referred to an existing task-delete confirmation flow, but inspection found that task-card deletion called the delete API immediately; the shared confirmation modal was only used for projects and properties. Extend the shared modal flow to task deletion so the tray's Delete action asks for confirmation before permanent removal.

## Implementation Notes & Decisions
- **Large-list scroll correction:** Week View's task list is the shared scroll owner for virtualized primary rows, inline quick-add, and the cancelled tray. VirtualList accepts an external scroll element and occupies its full content height rather than competing with the tray for a separate viewport. Windowing uses measured offsets and natural row heights, with a regression covering 51 primary tasks and 8 cancelled tasks.
- **Task grouping and state:** Both views separate cancelled tasks from the existing sorted task groups. Tray expansion is local to the view, resets when the tray becomes empty, and is not persisted; Day View also resets it when navigating to another date.
- **Tray actions:** Reuse `TaskCard` with a cancelled-tray variant that provides direct Edit, Restore, and Delete buttons without rendering task notes or cancellation reasons. Restore uses the existing lifecycle handler and sorting behavior.
- **Deletion confirmation:** Route task deletion through the shared confirmation modal with a localized, task-specific message. Dismissing the modal clears the pending deletion and preserves the task.
- **Layout and localization:** Keep the tray in the owning task list's scroll flow. Reuse semantic color and spacing tokens, logical spacing, English/Persian labels, responsive action sizes, and a mirrored restore icon in RTL.
- **Tests:** Final review verification passed with 174 backend tests and 1,075 frontend tests; the frontend suite used two workers. All 12 focused browser tests passed across mobile, tablet, and desktop, covering the large-list scroll regression, lifecycle reasons and restore, confirmed deletion/cancellation, and Persian RTL behavior at 360px. Initial concurrent checks hit timeouts; the limited-worker and sequential reruns passed.
- **Build and typing:** Final verification passed using the build steps directly: backend TypeScript, frontend Vue type checking, and the Vite production build. The browser-test TypeScript check also passed.
- **Verification limit:** The complete browser suite was not rerun during final verification. An earlier full `pnpm test:e2e:system` run exceeded the 300-second command timeout after its first 12 tests passed; only the 12 focused browser tests are confirmed passing for the final changes.
