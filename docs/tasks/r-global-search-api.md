# Task R — Global search API

Run after [Touch swipe actions](q-task-swipe-gestures.md).

Provide authenticated typed search over persisted history independent of the loaded week and project filter.

## Decisions

- **R1** Search persisted tasks of all statuses, including undated and existing occurrences, across title, description and lifecycle notes. Include day notes, week notes and project names. Exclude ungenerated occurrences, goals and metrics. Return one hit per entity.
- **R2** Trim and collapse whitespace. Use literal substring matching, case folding and Arabic/Persian yeh and kaf normalization. Prefer exact titles or names, then prefixes, then other title matches, then body matches. Break ties by newest relevant date, undated last, then kind and ID. Return 30 per page with Load more.

## Acceptance criteria

- [ ] For equal match ranks use the task date, day-note date or stored week start, newest first. Undated tasks and projects follow dated hits. Break ties by kind in the order task, day note, week note, project, then stable ID ascending (use the ISO key for notes). Page with the full sort key as cursor. Reset on query change. Test 31 tied hits without gaps or duplicates on unchanged data. Empty input returns no hits.

- [ ] Match task titles, descriptions, outcome and resolution notes, day notes, week notes and projects, including undated tasks.
- [ ] Return stable target IDs, result kinds and relevant status, project and nullable date context. Test cross-week matches, empty queries and limits without generating future occurrences.

## Verification

Follow [the testing guide](../TESTING.md) with strict, colocated tests. Run `pnpm test` and `pnpm build`. For UI changes, verify English and Persian, RTL, keyboard and touch at 360px, mobile, tablet and desktop widths. Run the applicable browser tests and record results.
