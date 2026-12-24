# Task H — Day notes and journaling

Run after [Morning rollover prompt](g-morning-rollover.md).

Check draft preservation when switching days or returning to the week during a save.

## Overview
Keep 7-day columns clean and focused on tasks while providing a rich, distraction-free environment for daily scratchpads and long-form journaling in DayView.

## Key Changes
1. **Uncluttering WeekView Columns:**
   - Remove the permanent, always-expanded day notes textarea from the bottom of each 7-day column.
   - In each day's column header, display a subtle note indicator:
     - Empty days retain a quiet actionable icon.
     - Day with notes: highlighted `📝` icon with an indicator dot.
2. **Deep Journaling in DayView:**
   - Clicking the note indicator in any day column header navigates directly to that day's **DayView**.
   - In DayView, the Day Note enjoys full-width, generous room for long-form thoughts, meeting logs, and Markdown formatting.
   - Retains instant auto-saving on blur.
   - Clicking "Back to Week" returns seamlessly to the 7-day board.

## Decisions

- **H1** Store plain Markdown text in the existing day note. Provide Edit and Preview with headings, emphasis, lists, links and code. Disable raw HTML. In Edit and Preview, determine direction separately for each paragraph, heading and list item from its first strong character. Ignore Markdown delimiters, leading numbers and punctuation. Use the interface direction only for neutral text. Align to each block’s logical start. Isolate URLs and code as LTR. Preserve source text, caret and selection during editing, save and reload. Keep toolbar direction tied to the app language. A quiet icon on empty days opens the focused editor too.
- **H2** Save changed content on blur, preview and navigation. Keep drafts and ordered saves keyed by date. Show unsaved state and Retry on failure. Returning to the week keeps the selected week.

## Acceptance criteria

- [ ] In English UI, type `## برنامه امروز`, `- بررسی API (نسخه ۲)` and an English paragraph in one note. Verify RTL heading and list, LTR paragraph, punctuation, marker placement, copy/paste and reload. Repeat with Persian UI and English content. Keep the column header aligned when the indicator changes.
- [ ] Day columns in the 7-day view no longer mount an empty note textarea.
- [ ] Days with notes display a clear note indicator in their header.
- [ ] Clicking the header note indicator navigates to DayView with the note editor focused.
- [ ] Auto-save on blur continues to function without data loss.

## Verification

Follow [the testing guide](../TESTING.md) with strict, colocated tests. Run `pnpm test` and `pnpm build`. For UI changes, verify English and Persian, RTL, keyboard and touch at 360px, mobile, tablet and desktop widths. Run the applicable browser tests and record results.
