# Task E — Backlog drag and priority

Run after [Backlog capture and scheduling](d-backlog-capture-and-scheduling.md).

Implement drag and priority controls. Verify the full backlog flow across A–E.

## Decisions

- **E1** One order for all active undated tasks. Reorder using visible neighbors while retaining hidden tasks’ relative order. New, moved and reactivated tasks append globally.
- **E2** Append to the destination’s active group as in existing calendar moves. Only same-list reorders use the insertion slot. Show the actual landing indicator and offer equivalent menu actions.

## Desktop drag/drop and manual priority
- Only active tasks initiate drag; non-active ordinary tasks use explicit actions/editor. Allow active backlog → dated day, active dated one-off → backlog, and active backlog → backlog reorder. Keep dated-day reorder and cross-day behavior from specs 21 and 20.
- Model backlog distinctly in drag/mutation types, such as a discriminated location union with a dated-day case and a backlog case. Do not use a string like `backlog` where an ISO date is expected. Scope range helpers to real dates.
- Cross-location moves append to the bottom of the destination's active group even if dropped visually between cards. Same-location reorder follows the visible active insertion slot. Show the append/insertion indicator where the task will actually land.
- New active backlog tasks, returned active tasks, and reactivated undated tasks append after every active undated task across all projects. Same-location/no-op saves do not reorder. Retain finite-order normalization, stable createdAt/ID tie-breakers, rollback, and pending indicators.
- One persisted active order belongs to the whole undated group. Under a project filter, reorder against visible active neighbors while preserving hidden tasks' relative order. Destination appends still use all projects, not merely visible neighbors.
- Expose **Move up / Move down** for active backlog tasks, with existing menu keyboard behavior and correct edge disabling/hiding. Completed/skipped/cancelled items keep existing non-priority ordering.
- Empty ready backlog and empty ready days are valid drop targets. A panel's header/empty region may append, but completed/cancelled content must not become a separate order group or accept a status-changing drop.
- Preserve virtual-list full-dataset geometry, source pinning, and scroll-owner behavior. Reuse existing virtualization for the primary backlog list above its established threshold. Support target auto-scroll without nesting a new conflicting scrollbar.
- Validate source ID/location/status and session at commit. Cancel drag on Escape, dragend, view/filter/date changes, panel closure, responsive target unmount, and logout. Reject external/stale payloads and pending conflicting actions; a failed/cancelled drop has no lasting mutation.
- Recurring occurrences may still reorder on their own date but must not advertise a valid backlog destination. Reject recurring-to-backlog drops at both drag and mutation/API boundaries, regardless of synthetic events.

- Keep the task in its source position with a pending indicator until the server confirms scheduling or unscheduling. Block duplicate moves. On success update membership and badge once, then refresh affected loaded views. Retry failed reads only. On rejection leave the source intact. On uncertain writes reconcile both locations by ID before permitting conflicting actions.

- Add every new label, count/plural form, no-date/scheduling explanation, disabled-recurrence reason, empty/loading/error/retry message, and live announcement to English and Persian catalogs. Use logical layout properties and localized date formatting; do not speak raw null or sentinel strings.
- Ensure capture, task menus, priority, Schedule, Move to Backlog, Back, panel toggle, cancelled tray, Retry, and View date all work with keyboard/touch. Restore focus to a meaningful remaining card, list heading, or control after a task leaves its source; do not focus an unmounted element.
- Announce successful placement/priority changes and failures with task-specific accessible messages. Desktop dragging is an enhancement; all data operations have non-drag controls. Keep Save/Cancel accessible in long editors and confirmation dialogs at small widths/heights.

## Verification matrix for implementation

Follow `docs/TESTING.md`, including test-first changes and colocated strictly typed tests. This matrix describes required future implementation coverage; it is not a claim that backlog tests already exist.

| Layer | Required cases |
| --- | --- |
| Migration/store | Upgrade a populated post-recurrence database; preserve dated one-offs and recurrence identity, intervals, tombstones, receipts, constraints, and indexes; store/query explicit null; distinguish omission; append/reactivate/reorder undated rows across projects; project detachment; stable ties and exhausted-order normalization. |
| Validation/API | Auth protection; create with null and valid date; reject missing/empty/impossible dates on create; omitted/null/valid-date updates; exact dated-range validation; disjoint backlog/range reads; all lifecycle statuses; authoritative counts including projectless rows; deletion/not-found; null recurrence enable and recurring-unschedule rejection with no partial writes. |
| Composable | Independent backlog/range readiness and retries; ID deduplication; stale loads before/after placement; outside-cache target date; null-safe recovery; pending source stability and confirmed placement; rapid moves/status/edit queues; normalization failure; count refresh failure after commit; project deletion; logout/login with old requests settling. |
| Components/integration | Capture defaults by context; expand draft; explicit No date vs invalid cleared input; Gregorian/Jalali scheduling; recurrence reset/retry; schedule/unschedule status matrix; filtered priority/hidden neighbors; empty/history-only/cancelled-only backlog; project fallback; meaningful focus; day/week exclusion; view/panel and Escape/Today behavior. |
| Drag geometry/integration | Active-only sources; empty targets; cross-location append; within-backlog slots; recurring rejection; external/stale drops; pending guards; panel closure/resize/filter/navigation cancellation; virtualized source and destination beyond mounted rows; auto-scroll and same ID exactly once. |
| Browser | Real API persistence after reload for capture, schedule, unschedule, lifecycle changes and priority; keyboard/touch alternatives; native desktop dragging both ways; filter/project deletion; independent load errors and recovery; English and Persian/RTL; mobile, tablet, desktop plus 360px; usable menus, sidebar dismissal, sticky editor actions, long titles/lists and no horizontal overflow. |

- Implementation completion requires `pnpm test`, `pnpm test:e2e:typecheck`, `pnpm build`, and browser verification per `docs/TESTING.md` (`pnpm test:e2e:system` on Android). Record actual results and environment limits without treating an incomplete run as a pass.

## Acceptance criteria

- [ ] A drop preview can show the intended slot. After release keep the source in place until confirmation per B2. Same-list priority keeps existing behavior.

- [ ] Active one-offs move both ways between panel and days. Recurring cards retain only same-day reorder. Empty targets, indicators, cancellation and stale drops work.
- [ ] Move up/down and drag respect filtered neighbors, global append order, virtualization and auto-scroll. Failed writes restore order.
- [ ] Verify the A–E acceptance criteria, including native desktop drag, reload, accessibility, RTL and compact layouts. Record results and limitations.

## Verification

Follow [the testing guide](../TESTING.md) with strict, colocated tests. Run `pnpm test` and `pnpm build`. For UI changes, verify English and Persian, RTL, keyboard and touch at 360px, mobile, tablet and desktop widths. Run the applicable browser tests and record results.
