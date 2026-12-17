---
id: AISDLC-1657
title: 'fix(desktop-app): Plans lists plans with open questions first, then newest first, with no Load more'
status: Done
assignee: []
created_date: '2026-12-17'
labels:
  - desktop-app
  - rfc-0066
priority: medium
dependencies: []
references:
  - desktop-app/src/views/RfcsView.tsx
  - desktop-app/src/views/views.test.tsx
  - pipeline-cli/src/read-seam/rfcs.ts
  - pipeline-cli/src/read-seam/range.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the Plans view (`RfcsView`) is where the operator finds plans that need an answer. Today `listRfcs` (`pipeline-cli/src/read-seam/rfcs.ts`) returns the registry in file order, oldest first (`RFC-NNNN` template, then `RFC-0002`, `RFC-0003`, ...), and the view pages 25 at a time (`PAGE_SIZE`) behind a "Load more" control. With 63 RFC files, plans with open questions and the newest plans sit on the third page. The requirement stands. 2. Deleted: the "Load more" control for this view; the whole list fits in one call (`MAX_PAGE_LIMIT` is 200). 3. Simplified: one sort in the read seam. 4. Accelerated: the plans that need the operator are at the top. 5. Automated: nothing new.

**Change.**

1. `listRfcs` sorts before paging: plans with `openQuestions > 0` first, then the rest; inside each group, newest first by RFC number (descending). The template entry stays filtered out by the view as today.
2. `RfcsView` requests the whole list in one call (limit `MAX_PAGE_LIMIT`) and renders no "Load more" control. If the total ever exceeds the limit, the view shows a one-line notice that the list is cut, never a silent cut.
3. Layout and wording follow the approved mockup (`.ai-sdlc/artifacts/_drafts/desktop-mockup-2026-12-14/`).

## Acceptance Criteria

- [x] #1 Read-seam test: with RFCs 0002 (no OQ), 0010 (2 OQs), 0040 (no OQ), 0050 (1 OQ), the order is 0050, 0010, 0040, 0002.
- [x] #2 View test: 30 plans render in one list with no "Load more" control.
- [x] #3 View test: a total above the limit shows the cut notice.
- [x] #4 Screenshot of the Plans view next to the mockup reference in the PR body.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "RFC list order desktop plans"` checked on 2026-12-17; no entries cited.
- **Evidence.** `listRfcs(root, {limit: 3})` on main returns `RFC-NNNN, RFC-0002, RFC-0003` of 63.
- **Records.** RFC-0066 (desktop app), AISDLC-1556 (RFC read seam), AISDLC-1608 (plan detail).
- **Operator, 2026-12-17:** approved this title.

## Final Summary

## Summary

`listRfcs` now sorts plans with open questions first, then newest first by RFC number, before paging. The Plans view loads the whole list in one call with no "Load more" control and shows a notice if the list is cut. Draft PR #3741 is open.

## Changes

- pipeline-cli/src/read-seam/rfcs.ts
- pipeline-cli/src/read-seam/read-seam.test.ts
- desktop-app/src/views/RfcsView.tsx
- desktop-app/src/views/use-view.tsx
- desktop-app/src/views/views.test.tsx
- desktop-app/src/views/design-fixes.test.tsx
- desktop-app/docs/screenshots/plans/plans-sorted.png
- desktop-app/docs/screenshots/plans/mockup-reference.png

## Design decisions

The screenshot renders the Plans view alone with this repository's real RFC data in light theme, without the app header and rail. The status badges sit next to the titles there, while the mockup right-aligns them; I did not change row styling. I added a `hideFigure` prop to `PagedBody`, and the "Plans n" count now excludes the template. Two paging tests in design-fixes.test.tsx moved from the Plans view to the Memories view. The backlog task file has an uncommitted status change (In Progress) in /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1657 that was there before my edits, and I left it out of the commit. My first commit attempt failed on the 100-character header limit and may have left a `lint-staged automatic backup` entry at stash@{0}; the stack is shared, so I did not drop it.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (================================================================================)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
