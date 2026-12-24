# Task T — Global search palette

Run after [Search result navigation](s-global-search-navigation.md).

Connect R and S to the header and keyboard system.

## Decisions

- **T1** Header button or Cmd/Ctrl+K opens it outside conflicting dialogs. Slash opens it outside editing controls. Start after one nonblank character and 200 ms idle. Ignore stale responses. Show instructions for blank input and keep no search history after closing.
- **T2** Keep focus in the search field with the first result active. Up/down changes the active result. Enter or click invokes S. Escape or backdrop click cancels and restores focus. Successful navigation focuses the target. Include shortcuts in P’s help.

## Acceptance criteria

- [ ] Isolate matched text and highlights so Persian excerpts keep their direction inside English results.

- [ ] Header button, Cmd+K, Ctrl+K and / outside inputs open the dialog. Include shortcuts in help. Escape and outside click close it.
- [ ] Show current matches with localized dates or No date, title, status and project badge where applicable. Ignore stale responses and show loading, empty and failure states.
- [ ] Arrow keys, Enter and click select results. Verify navigation, highlight and focus for each result kind in browser tests.

## Verification

Follow [the testing guide](../TESTING.md) with strict, colocated tests. Run `pnpm test` and `pnpm build`. For UI changes, verify English and Persian, RTL, keyboard and touch at 360px, mobile, tablet and desktop widths. Run the applicable browser tests and record results.
