# Task B — Backlog loading and recovery

Run after [Backlog storage and API](a-backlog-storage-and-api.md).

Implement the API client, caches and placement state. Expose pending state for later UI tasks.

## Decisions

- **B1** Load all undated tasks on first access, filter locally and render only visible rows for long lists. Fetch badge counts separately so opening the calendar stays light.
- **B2** Keep the task in its source position with a pending indicator until the server confirms scheduling or unscheduling. Block duplicate moves. On success update membership and badge once, then refresh affected loaded views. Retry failed reads only. On rejection leave the source intact. On uncertain writes reconcile both locations by ID before permitting conflicting actions.

- Maintain independent backlog and week states: idle, loading, ready, error. First backlog access loads it; subsequent opens may use a ready cache. An empty successful response is different from not loaded or failed.
- Initial backlog loading replaces its list with an accessible loading state. Failure shows an inline error and Retry, never a misleading empty list. A backlog failure does not replace a usable calendar; a week failure does not hide a usable backlog view/panel. Disable drops into a target whose authoritative list is not ready.
- Reconcile by task ID and load scope. Installing a week must not erase backlog rows; installing backlog must not erase dated ranges. A response started before scheduling/unscheduling must not restore the task to its old location. Do not show the same ID in both places or let an old response remove its newer state.
- Invalidate/reload both affected scopes on placement changes, including destinations outside the visible week. Fetch only necessary scopes; never manufacture a seven-day range from null or use a full-history reload as backlog recovery.
- Preserve spec 21's latest-navigation, mutation-revision, count-refresh, and session-generation protections. Logout/login clears backlog data, load/error state, requests, pending actions, and UI state; stale results cannot populate the new session.

## Filtering, counts, project deletion, and summaries
- Backlog list, cancelled tray, empty state, and active badge respect the selected project. All Tasks includes projectless undated rows. Selecting a project does not materialize recurrence or create separate backlog copies/orders.
- Changing a task's project in a filtered backlog may remove it from that filtered list, but never deletes it or changes its date/status/order. The all-project view must reveal it at the persisted position.
- Deleting a project detaches undated tasks to No project, just as dated tasks are detached; preserve all lifecycle states and notes. Project-deletion confirmation includes undated rows of every status through the existing all-status count. Reconcile selected-project fallback, quick-add project, cache contents, and counts after deletion.
- Existing global sidebar counts continue to count all persisted non-cancelled tasks, including undated completed/skipped rows. Do not silently redefine the misleading existing `ActiveTaskCounts` fields. Backlog's separate badge is active-only, not the length of the primary list or the global sidebar count.
- Scheduling/unscheduling alone changes the backlog badge when the task is active, but does not change existing global/project totals. Completion, skip, cancel, restore, creation, deletion, and project reassignment update each count according to its declared status/scope. Missing counts stay unavailable, not fabricated zeroes from a partial cache.
- Null-dated tasks never appear in a day column, Day View, day/week completion denominator, week summary, property totals, day/week notes, or rollover eligibility. Guard date comparisons before comparing null with today or deriving a week.

## Mutation failures, recovery, and concurrency
- Reuse serialized task mutations. Scheduling and unscheduling change one persisted row. Preserve the existing behavior of unrelated calendar actions.
- Keep the task in its source position with a pending indicator until the server confirms scheduling or unscheduling. Block duplicate moves. On success update membership and badge once, then refresh affected loaded views. Retry failed reads only. On rejection leave the source intact. On uncertain writes reconcile both locations by ID before permitting conflicting actions.
- Recover the authoritative backlog and affected dated ranges after uncertain/partial ordering writes. Preserve spec 21's policy of blocking conflicting queued writes until reconciliation. Failed reconciliation remains visibly retryable; do not report a completed move or show a task as permanently lost.
- Resolve races with backlog/weekly loads, filter changes, rapid moves, status changes, recurrence conversion, and project deletion. A stale ordinary-task card must not bypass a newly enabled recurrence restriction; the backend is authoritative and rejects unsafe movement.
- A successful task write followed by a failed count refresh or destination read remains a successful write. Retry the failed read, not a new task creation or recurrence command. Keep recovery errors scoped and avoid unhandled event rejections reaching the app error boundary.
- Preserve existing multi-tab consistency expectations: reload/Retry fetch authoritative data; the backlog feature does not add realtime synchronization, offline queues, cross-client conflict versioning, or unconditional last-writer rollback. A missing/deleted task returns existing not-found behavior and is reconciled out of stale local lists.

| Layer | Required cases |
| --- | --- |
| Composable | Independent backlog/range readiness and retries; ID deduplication; stale loads before/after placement; outside-cache target date; null-safe recovery; pending source stability and confirmed placement; rapid moves/status/edit queues; normalization failure; count refresh failure after commit; project deletion; logout/login with old requests settling. |

## Acceptance criteria

- [ ] Hold the write response open in tests. Verify source position, order and counts stay unchanged until confirmation. Test rejection, lost response and failed destination refresh independently.

- [ ] Load undated rows on demand, independently of week readiness. Preserve authoritative counts, retries and session isolation.
- [ ] Server-confirmed moves across loaded and unloaded weeks preserve one identity. Stale loads, failed writes, queued edits and failed refreshes reconcile safely.
- [ ] Project changes and deletion update caches. Dated summaries and date helpers exclude undated rows.

## Verification

Follow [the testing guide](../TESTING.md) with strict, colocated tests. Run `pnpm test` and `pnpm build`. For UI changes, verify English and Persian, RTL, keyboard and touch at 360px, mobile, tablet and desktop widths. Run the applicable browser tests and record results.
