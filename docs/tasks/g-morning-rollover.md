# Task G — Morning rollover prompt

Run after [Rollover eligibility and batch moves](f-rollover-query-and-batch.md).

Use F for counts, lists and batch moves. Refresh affected weeks and eligibility after moves, filter changes and local midnight.

## Overview
Give users a gentle way to rescue active tasks left on previous days without automatically disturbing skipped, completed, or cancelled work.

## Context (current code)
- Tasks have a nullable date and one of the statuses `active`, `completed`, `skipped`, or `cancelled`.
- The current planner can move tasks through its existing Move action, but it has no morning rollover prompt or batch rescue flow.
- `useTodayISO` provides the browser's local date. Week View and Day View own different navigation contexts.
- spec 20 defines that active tasks moved to another day land at the bottom of that day's active group.

## Key Changes
1. **Find eligible tasks:**
   - Use F to find only active tasks dated before the browser's current local date.
   - Exclude skipped, completed, and cancelled tasks.
   - Recurring instances are excluded from this rollover flow.
   - Apply the active project filter when counting and listing tasks, so the prompt matches the tasks visible to the user.
2. **Show the Today prompt:**
   - Show an unobtrusive prompt on Today's column only when today is visible in Week View.
   - Show the equivalent prompt in Day View only when the focused day is today.
   - Use copy equivalent to: `You have X unfinished tasks from previous days — Move to Today / Reschedule`.
   - Do not show the prompt when there are no eligible tasks or when the user is viewing another week/day.
3. **Invoke the batch operation from F:**
   - `Move to Today` submits the IDs behind the displayed count, even while collapsed. Move only those still eligible in that project scope. Refresh the prompt after the response. If the local day or filter changes before submission, refresh first.
   - Keep each task active.
   - Place the moved tasks at the bottom of today's active group, using their previous relative order by date and then active-task order as defined by spec 20.
   - Save the batch safely and report failures without claiming that an unsuccessful task was moved.
4. **Reschedule individually:**
   - `Reschedule` expands the prompt into the eligible task list.
   - Each listed task exposes the existing Move action/modal so the user can choose today or a later date.
   - Rescheduling one task removes it from the eligible list after a successful save; failed saves keep it available.
5. **Dismissal and repeat behaviour:**
   - An `✕` dismisses the prompt for the rest of the current local day.
   - Store only the dismissal marker in `localStorage`; do not persist task data there.
   - The prompt may appear again on a later local day when new eligible tasks remain.
6. **Localization and responsive behaviour:**
   - Add prompt text, count text, action labels, dismissal label, empty state, loading state, and failure messages to English and Persian catalogs.
   - Support RTL text and controls without horizontal overflow at mobile (≥360px), tablet, and desktop widths.

## Dependencies
- **spec 20:** use its active-task landing/order rules when moving tasks to Today.
- **Existing Move action/modal:** reuse it for individual rescheduling.

## Out of scope
- Automatically moving skipped, completed, or cancelled tasks.
- Changing a skipped task's status; users can reschedule it manually through the task editor/modal if needed.
- Rollover for tasks without a date or recurring task-series generation.
- Persisting rollover task data in localStorage.
- Adding a separate server-side scheduler or notification system.

## Decisions

- **G1** Only on visible Today in Week or Day View. Refresh on local midnight, return to the tab, project changes and relevant writes. Preserve the prompt on errors with Retry.
- **G2** Dismiss for the whole local day across projects on this browser. Store only the date, with in-memory fallback. Switching filters will stay quiet.
- **G3** Offer today or later in this prompt. The ordinary editor still accepts any date. Each successful rescue leaves the list.

## Acceptance criteria
- [ ] Only active tasks dated before today qualify for rollover.
- [ ] Skipped, completed, and cancelled tasks never appear in the rollover count or list.
- [ ] The prompt appears only on today's visible Week View column or today's Day View.
- [ ] The active project filter controls which eligible tasks are counted and listed.
- [ ] `Move to Today` moves the still-eligible submitted IDs in F’s order. Report moved and skipped counts separately. Test an item completed elsewhere and a newly eligible task appearing after the prompt loads.
- [ ] `Reschedule` expands individual tasks with the existing Move action/modal.
- [ ] Successful individual rescheduling removes the task from the list; failed saves preserve it and show an error.
- [ ] Dismissing the prompt hides it for the rest of the local day and allows it to reappear on a later day.
- [ ] English and Persian strings exist, and the prompt works at mobile, tablet, and desktop widths, including RTL.
- [ ] Strict TypeScript, component/integration/API tests, and browser tests cover eligibility, filters, batch and individual moves, dismissal persistence, failures, and responsive layouts.

## Verification

Follow [the testing guide](../TESTING.md) with strict, colocated tests. Run `pnpm test` and `pnpm build`. For UI changes, verify English and Persian, RTL, keyboard and touch at 360px, mobile, tablet and desktop widths. Run the applicable browser tests and record results.
