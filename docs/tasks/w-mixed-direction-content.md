# Task W — Respect the language of each task and note

Run after [Task V](v-month-header-alignment.md).

In English UI the existing build gave `بررسی نسخه ۲ (API) — تست؟` an LTR task title. Reverse the test with an English title in Persian UI. Use H for Markdown.

## Acceptance criteria

- [ ] Determine direction independently for titles, descriptions, notes, projects, goals, property names and search excerpts. Use the first strong character and logical alignment. Isolate labels from badges, counts, dates, punctuation and neighboring text. Keep interface controls in the app direction.
- [ ] Verify creation, editing, cards, cancelled trays, Backlog, Day View and search. Test leading digits, emoji, parentheses, URLs and mixed paragraphs. Highlighting a match must preserve direction.
- [ ] Verify selection, copying, changing language and saving preserve the original text. Test H’s Markdown fixtures in both directions. Keep code readable and prevent long links from widening the page.

## Verification

Follow [the testing guide](../TESTING.md). Reproduce failures before fixing them. Add browser coverage for the listed checks. Preserve passing layouts. Test English and Persian at 360, 390, 820, 1024, 1025 and 1440 CSS pixels. Record measurements and any remaining limits. Run the applicable browser suite, `pnpm test` and `pnpm build`.
