# Task S — Search result navigation

Run after [Global search API](r-global-search-api.md).

Implement and test selection handling for R before exposing the palette.

## Decisions

- **S1** Temporarily reveal it in All Projects with Restore filter. Keep the saved preference. An explicit project selection, including a project search hit, becomes the new filter.
- **S2** Dated tasks and day notes open Day View. Undated tasks open Backlog. Week notes open the exact stored week, using a temporary week-start override when needed. Projects open the current calendar week with their filter. Expand cancelled trays, scroll to virtualized rows, focus the hit and highlight for two seconds. Respect reduced motion.
- **S3** Refresh by identity once and follow the current location. If deleted, keep the query and explain that the result is unavailable. Offer Retry on load failure. Clear temporary week overrides on ordinary calendar navigation.

## Acceptance criteria

- [ ] Save the configured week start before the first override. Keep it unchanged across successive search selections. Restore it on ordinary calendar navigation, leaving the week-note result, or logout. Use the original highlighting context for the note and anchor subsequent navigation on the focused date. Never write an override to settings.

- [ ] Load the target week or day, focus the matching note or task and briefly highlight it. Reveal filtered, cancelled and virtualized cards.
- [ ] Open undated tasks in Backlog without date navigation. Project results select the project. Handle missing targets and failed loads with useful feedback.

## Verification

Follow [the testing guide](../TESTING.md) with strict, colocated tests. Run `pnpm test` and `pnpm build`. For UI changes, verify English and Persian, RTL, keyboard and touch at 360px, mobile, tablet and desktop widths. Run the applicable browser tests and record results.
