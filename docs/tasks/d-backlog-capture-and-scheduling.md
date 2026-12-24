# Task D — Backlog capture and scheduling

Run after [Backlog view and panel](c-backlog-view-and-panel.md).

Implement capture, editing and non-drag scheduling. The drag column in the matrix defines the handoff to E.

## Decisions

- **D1** Backlog starts undated. Calendar capture uses its selected day. Inherit the selected project or the existing session choice under All Projects, including No project. Expanding the editor preserves the draft.
- **D2** Stay in place and offer View date. Schedule defaults to local today and accepts past or future dates. This lets users schedule several items in succession.
- **D3** Keep the saved one-off and retry only recurrence against its ID. Switching back to No date before saving clears the recurrence selection with an explanation.

## Capture and task editing
- Backlog quick capture requires a nonblank title and uses `date: null`. Trim/reject whitespace-only titles consistently with calendar capture, enforce the existing title limit, and create an active task with empty description/notes unless supplied by the full editor.
- Under a selected project, default new backlog tasks to that project. Under All Tasks, use the existing session quick-add project selection behavior, including explicit No project and safe fallback if a remembered project was deleted. Do not accidentally choose the first project when No project was explicitly selected.
- Expanding quick capture into the full editor retains draft title/project and no-date state. It does not choose today, lose the draft, or create a row before Save.
- Add an explicit **No date** choice and a schedule/date control to `TaskModal.vue`. For a dated ordinary task, selecting No date is an intentional unschedule. Clearing an input while dated mode is selected is a validation error, not an accidental unschedule. Existing calendar capture remains dated by default.
- In undated mode, render **No date** instead of formatting/parsing null. Hide/disable the actual date picker with appropriate explanation. Selecting dated mode for an undated task defaults the picker to the browser's local today; Save or Schedule confirms the chosen date. Cancel has no effect.
- Reuse Gregorian/Jalali pickers and localized formatting for scheduling. Persist Gregorian ISO dates regardless of display calendar; do not use UTC conversion to choose local today. Weekly/monthly recurrence defaults are derived only from a valid selected date.
- Preserve title, description, project, notes, lifecycle status, task ID, and createdAt when assigning/clearing dates. Reopening the same task shows its saved date/no-date state. Editing content alone does not change its date or priority.
- Follow existing pending-save/draft/error behavior. Prevent duplicate submissions while pending, retain drafts on known failed saves, show localized feedback, and allow retry. Do not automatically retry an ordinary create whose commit outcome is unknown in a way that can create a duplicate; reconcile or explain uncertainty. The backlog feature does not promise a new global offline/idempotent creation system.

## Schedule and unschedule without dragging
- Provide **Schedule…** for undated ordinary tasks and **Move to Backlog** for dated ordinary tasks, using shared app/mutation logic. Reuse `MoveModal.vue` for valid date selection where possible; the editor also supports both transitions.
- These actions work by keyboard and touch on every supported viewport, including from Day View and cancelled-task presentation. A status change is never required just to move an ordinary task into or out of backlog.
- Schedule can target a past, today, or future date. There is no due-time, deadline, automatic rollover, or overdue status implied by scheduling.
- On success, backlog membership updates and persists after reload. Keep the current view and filter; **View date** deliberately opens the target Day View and its containing week after a successful save. If that range fails to load, use spec 21's range Retry behavior rather than repeating the schedule command.
- Unscheduling does not store a return date. Scheduling again requires a selected date; do not silently restore a previous date. Repeating a successful placement request is a placement no-op and must not keep appending/reprioritizing the task.

## Lifecycle behavior and preservation matrix

| Source | Assign a date | Clear date / Move to Backlog | Drag | Resulting lifecycle/content |
| --- | --- | --- | --- | --- |
| Ordinary active | Allowed | Allowed | Allowed between supported locations | Active; preserve ID/content/notes; append on location change. |
| Ordinary completed | Allowed | Allowed | Not allowed | Remains completed; preserve notes and normal completed ordering. |
| Ordinary skipped | Allowed | Allowed | Not allowed | Remains skipped; retain skip reason/history. |
| Ordinary cancelled | Allowed through explicit action/editor | Allowed through explicit action/editor | Not allowed | Remains cancelled in the destination's cancelled tray. |
| Recurring occurrence, any status | Existing date only; cross-date changes rejected | Rejected | Active same-day reorder only | No series, interval, exception, date, or status change. |

## Recurrence boundary owned by the backlog feature
- An undated task cannot enable recurrence through either UI or API. Explain **Schedule this task before making it recurring**. Never derive a series start date from null, creation time, an old date, or an implicit today.
- Users may select a date in the editor and then choose recurrence. Persist that date on the same ordinary task before invoking spec 21's enable flow; if the recurrence step fails, retain the dated one-off and retry against its existing ID. Do not create another source task or pretend both writes were atomic. New dated recurring creation continues to use spec 21's existing source-intent/receipt flow.
- If recurrence is selected for an ordinary task and the user switches back to No date before saving, reset recurrence to **Does not repeat** and announce/explain the reset. Save must never send null plus a recurrence rule. A pending recurrence retry follows spec 21's existing locked-intent safeguards rather than being silently changed into an undated request.
- Enabling recurrence for a saved former-backlog task uses spec 21's effective-date rule: later of browser-local enable date and selected source date. Preserve a past-dated source, but do not backfill the intervening dates. Scheduling alone never generates a series.
- An existing recurring occurrence cannot be unscheduled, including after stopping its series. Hide/disable date-clearing and Move to Backlog controls, and reject a direct null-date mutation with the existing recurrence date-conflict convention. A request combining null date with other fields must fail without partial content/status changes.
- The backlog feature does not detach an occurrence, stop/delete a series as a side effect of unscheduling, or create a tombstone to permit movement. Task N's future one-off clone flow is separate; the backlog feature must not add a dead clone action while N is unimplemented.

- Keep the task in its source position with a pending indicator until the server confirms scheduling or unscheduling. Block duplicate moves. On success update membership and badge once, then refresh affected loaded views. Retry failed reads only. On rejection leave the source intact. On uncertain writes reconcile both locations by ID before permitting conflicting actions.

- Add every new label, count/plural form, no-date/scheduling explanation, disabled-recurrence reason, empty/loading/error/retry message, and live announcement to English and Persian catalogs. Use logical layout properties and localized date formatting; do not speak raw null or sentinel strings.
- Ensure capture, task menus, priority, Schedule, Move to Backlog, Back, panel toggle, cancelled tray, Retry, and View date all work with keyboard/touch. Restore focus to a meaningful remaining card, list heading, or control after a task leaves its source; do not focus an unmounted element.
- Announce successful placement/priority changes and failures with task-specific accessible messages. Desktop dragging is an enhancement; all data operations have non-drag controls. Keep Save/Cancel accessible in long editors and confirmation dialogs at small widths/heights.

| Layer | Required cases |
| --- | --- |
| Components/integration | Capture defaults by context; expand draft; explicit No date vs invalid cleared input; Gregorian/Jalali scheduling; recurrence reset/retry; schedule/unschedule status matrix; filtered priority/hidden neighbors; empty/history-only/cancelled-only backlog; project fallback; meaningful focus; day/week exclusion; view/panel and Escape/Today behavior. |

## Acceptance criteria

- [ ] Schedule and Move to Backlog follow B2. Show View date only after confirmation.

- [ ] Quick capture, expanded drafts, project defaults and explicit No date work with both calendars.
- [ ] Schedule, Move to Backlog and View date preserve identity, status and notes across reload for all ordinary statuses. Keyboard and touch work.
- [ ] Block recurring moves and undated recurrence. Test scheduling before enabling recurrence, failed second saves, ambiguous creates and retry without duplicates.

## Verification

Follow [the testing guide](../TESTING.md) with strict, colocated tests. Run `pnpm test` and `pnpm build`. For UI changes, verify English and Persian, RTL, keyboard and touch at 360px, mobile, tablet and desktop widths. Run the applicable browser tests and record results.
