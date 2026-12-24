# Task A — Backlog storage and API

Start here. Ordering and recurrence are already merged in specs 20 and 21.

Implement the storage and API contract. Keep existing calendar callers working while B–E add client behavior.

## Decisions

- **A1** Require a date or explicit `null` on creation. On edit, omission keeps the date and `null` clears it. Reject blank strings. This prevents accidental moves.
- **A2** Allow all four statuses. Preserve identity, notes, status and project when scheduling or clearing a date. A completed idea can stay in Backlog.
- **A3** Require a saved date before enabling recurrence. Keep every occurrence on its original date, even after stopping a series. N can duplicate it into Backlog.
- **A4** Preserve existing sidebar counts of non-cancelled tasks and deletion counts of all statuses. Count only active undated tasks in the filtered Backlog badge. Calendar summaries exclude them.

## Data model, migration, and validation
- Widen only task dates to `string | null` in storage/domain/API/editor contracts. Keep task IDs, status, project, description, notes, finite `sortOrder`, and timestamps. Do not make recurrence occurrence dates, recurrence effective dates, task-range bounds, day/week notes, or property-value dates nullable.
- New ordinary-task requests must provide either a real Gregorian ISO date-only value (`YYYY-MM-DD`) or explicit null. Reject impossible dates, empty/whitespace strings, date-times, and malformed values. Existing dated callers continue to work without changing their payload shape.
- On update, an omitted date is unchanged; explicit null unschedules. Apply this distinction consistently to validation, store placement, pending changes, recovery snapshots, and recurrence checks. Do not use nullish coalescing to implement this distinction.
- Backlog is defined solely by `date IS NULL`, across every lifecycle status. No sentinel date, empty-string date, separate backlog flag, or separate task table. `projectId: ''` remains the existing **No project** representation.
- Generate a new Drizzle migration after spec 21's latest migration. If rebuilding SQLite's tasks table is necessary, preserve IDs, dates, content, statuses, notes, order, timestamps, recurrence linkage, indexes, foreign keys, recurrence exceptions/intervals, and source-operation receipts. Do not edit already-applied recurrence migrations or regenerate unrelated metadata.
- Existing dated rows retain their dates, state, and relative order. Do not reinterpret legacy malformed date strings as backlog; the migration must not silently invent dates or discard rows.
- Keep recurrence-only commands and occurrence metadata strictly dated even though ordinary tasks accept null. A recurring occurrence always has a date equal to its scheduled occurrence date. Reject attempts to clear it before performing any write.

## Read contracts and independent load scopes
- Add an authenticated `GET /api/tasks/backlog` returning the complete undated task set and authoritative task counts in a typed response. Register it before a generic task-ID GET if such a route exists when the backlog feature is implemented. Query with SQL `IS NULL`; do not load all history and filter it in JavaScript.
- Keep spec 21's seven-day range endpoint strictly dated and unchanged in purpose: it materializes recurrence for that range and returns dated rows only. Backlog reads do not generate occurrences or query arbitrary historical weeks.
- Extend authoritative count responses with clearly named active-undated totals and per-project counts for the Backlog badge. Obtain the badge without fetching the backlog task dataset at bootstrap. Include projectless tasks in the all-project total even though there is no project-row entry for them.
- Preserve legacy unfiltered task/state endpoints if retained after spec 21; their complete task collections must include null-dated rows. Normal app initialization must not revert to loading all task history.

- New active backlog tasks, returned active tasks, and reactivated undated tasks append after every active undated task across all projects. Same-location/no-op saves do not reorder. Retain finite-order normalization, stable createdAt/ID tie-breakers, rollback, and pending indicators.
- One persisted active order belongs to the whole undated group. Under a project filter, reorder against visible active neighbors while preserving hidden tasks' relative order. Destination appends still use all projects, not merely visible neighbors.

- Deleting a project detaches undated tasks to No project, just as dated tasks are detached; preserve all lifecycle states and notes. Project-deletion confirmation includes undated rows of every status through the existing all-status count. Reconcile selected-project fallback, quick-add project, cache contents, and counts after deletion.
- Existing global sidebar counts continue to count all persisted non-cancelled tasks, including undated completed/skipped rows. Do not silently redefine the misleading existing `ActiveTaskCounts` fields. Backlog's separate badge is active-only, not the length of the primary list or the global sidebar count.
- Scheduling/unscheduling alone changes the backlog badge when the task is active, but does not change existing global/project totals. Completion, skip, cancel, restore, creation, deletion, and project reassignment update each count according to its declared status/scope. Missing counts stay unavailable, not fabricated zeroes from a partial cache.
- Null-dated tasks never appear in a day column, Day View, day/week completion denominator, week summary, property totals, day/week notes, or rollover eligibility. Guard date comparisons before comparing null with today or deriving a week.

## Out of scope

- Recurring backlog templates, detached occurrences, new recurrence rules, and automatic series stop/delete on placement.
- Separate Someday/Parking Lot lists, nested backlog sections, tags, due dates/times, reminders, automatic scheduling, and scheduled-date history.
- Bulk moves/deletes, undo infrastructure, archive retention policy, new search/pagination, realtime multi-tab sync, or an offline/idempotency subsystem.
- Implementing cloning, rollover, global search, shortcut systems, or persisted view preferences from other task files.

| Layer | Required cases |
| --- | --- |
| Migration/store | Upgrade a populated post-recurrence database; preserve dated one-offs and recurrence identity, intervals, tombstones, receipts, constraints, and indexes; store/query explicit null; distinguish omission; append/reactivate/reorder undated rows across projects; project detachment; stable ties and exhausted-order normalization. |
| Validation/API | Auth protection; create with null and valid date; reject missing/empty/impossible dates on create; omitted/null/valid-date updates; exact dated-range validation; disjoint backlog/range reads; all lifecycle statuses; authoritative counts including projectless rows; deletion/not-found; null recurrence enable and recurring-unschedule rejection with no partial writes. |

## Acceptance criteria

- [ ] Migrate populated SQLite safely. Preserve recurrence artifacts and existing order. Keep both builds passing with null-safe boundary types.
- [ ] Create requires an explicit date or null. Omitted updates preserve placement. Invalid dates and recurrence conflicts fail without partial writes.
- [ ] Authenticated backlog and week reads are disjoint. Counts, global undated priority, reactivation and project deletion pass store and API tests.

## Verification

Follow [the testing guide](../TESTING.md) with strict, colocated tests. Run `pnpm test` and `pnpm build`. For UI changes, verify English and Persian, RTL, keyboard and touch at 360px, mobile, tablet and desktop widths. Run the applicable browser tests and record results.
