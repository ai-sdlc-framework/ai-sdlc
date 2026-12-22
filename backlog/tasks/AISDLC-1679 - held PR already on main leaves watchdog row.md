---
id: AISDLC-1679
title: 'fix(hierarchy): watchdog stops reporting a held PR whose change already landed on main through another PR'
status: In Progress
assignee: []
created_date: '2026-12-22'
labels:
  - fix
  - hierarchy
priority: medium
dependencies: []
references:
  - pipeline-cli/src/hierarchy/handoff-readers.ts
  - pipeline-cli/src/hierarchy/superseded.ts
  - pipeline-cli/src/hierarchy/reconcile.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the `pr-held-for-planner` row exists so that held work is not forgotten. A PR whose every changed file is already identical on main holds no work. `readPrHeld` (`pipeline-cli/src/hierarchy/handoff-readers.ts` lines 400-412) drops a record only when it is landed, closed or merged (`hasPr`, lines 375-376), so an open duplicate stays pending. The content comparison exists in `closeSupersededPr` (`pipeline-cli/src/hierarchy/superseded.ts`), but it runs only after the CLI-branch gate (`isCliBranchShape`), so a hand-made branch is never compared. PR #3780 (branch `fix/planner-allow-chrome`, one file, `.ai-sdlc/model-routing.yaml`) has the same blob at its head as the merge commit of #3783 (`fbd99eb38`, merged 2026-12-20T03:28:47Z). The watchdog log shows 22 notices for `pr-held-for-planner/pr-3780` after that merge, until the operator had it closed on 2026-12-21T01:46Z. 2. Deleted: the row entry for a PR with nothing left to land. 3. Simplified: split the existing content-and-attribution check out of `closeSupersededPr` as a read-only function; when reconcile routes an open PR to the planner, record on its landing record the merged PR, merge commit and head sha it was found in; `readPrHeld` skips such a record. 4. Accelerated: none. 5. Automated: none. Closing is unchanged: only CLI-opened branches are closed (DEC-0266), and a hand-made PR stays open for the operator.

## Context

- Knowledge store: `node pipeline-cli/bin/cli-context.mjs query "held PR landed through another PR watchdog superseded"` returned no results on 2026-12-22.
- Board records: `.ai-sdlc/dispatch/landing/3780.json`, `3783.json`, and `.ai-sdlc/dispatch/watchdog.jsonl`.
- AISDLC-1011 and DEC-0266 (superseded close), AISDLC-1529 (label holds in this row), AISDLC-959 (a closed PR's record expires).

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 An open PR routed to the planner from a branch the CLI did not open, whose every changed file is identical on main through one merged PR, is not pending in the `pr-held-for-planner` row (regression test using the PR #3780 and #3783 shape; it fails before the fix).
- [ ] #2 That PR is not closed or commented on, and stays in the report's `heldPrs` list with a reason naming the merged PR, so it can still be closed by the operator (test).
- [ ] #3 A PR with any file that differs on main, an unreadable file, a truncated file list, or files landed through different PRs stays pending (test).
- [ ] #4 A new head sha on the held PR makes it pending again until the new head is checked (test).
- [ ] #5 A label hold (`action: held`) stays pending as today, whatever main holds (test).
- [ ] #6 A repeat reconcile pass over an unchanged PR head and unchanged main makes no further file-content reads (test with a stubbed runner).
- [ ] #7 The existing superseded-close tests pass unchanged.
- [ ] #8 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
<!-- AC:END -->
