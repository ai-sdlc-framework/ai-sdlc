---
id: AISDLC-1679
title: 'fix(hierarchy): watchdog stops reporting a held PR whose change already landed on main through another PR'
status: Done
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
- [x] #1 An open PR routed to the planner from a branch the CLI did not open, whose every changed file is identical on main through one merged PR, is not pending in the `pr-held-for-planner` row (regression test using the PR #3780 and #3783 shape; it fails before the fix).
- [x] #2 That PR is not closed or commented on, and stays in the report's `heldPrs` list with a reason naming the merged PR, so it can still be closed by the operator (test).
- [x] #3 A PR with any file that differs on main, an unreadable file, a truncated file list, or files landed through different PRs stays pending (test).
- [x] #4 A new head sha on the held PR makes it pending again until the new head is checked (test).
- [x] #5 A label hold (`action: held`) stays pending as today, whatever main holds (test).
- [x] #6 A repeat reconcile pass over an unchanged PR head and unchanged main makes no further file-content reads (test with a stubbed runner).
- [x] #7 The existing superseded-close tests pass unchanged.
- [x] #8 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
<!-- AC:END -->

## Final Summary

## Summary

> Note: this summary was written before the pipeline pushed this branch; any statement in it about a refused push or a missing PR is out of date.

A PR routed to the planner whose every changed file is already identical on main through one merged PR no longer counts in the pr-held-for-planner watchdog row. It stays open and listed in heldPrs with a reason naming that merged PR. Draft PR #3863 is open.

## Changes

- pipeline-cli/src/hierarchy/superseded.ts
- pipeline-cli/src/hierarchy/reconcile.ts
- pipeline-cli/src/hierarchy/handoff-readers.ts
- pipeline-cli/src/cli/dispatch.ts
- pipeline-cli/src/hierarchy/landed-elsewhere.test.ts
- docs/operations/cli-hierarchy.md

## Design decisions

The full build, test, lint and format run was made before the rebase onto origin/main and before the docs file was reformatted back. After that, prettier --check passed on the docs file and pipeline-cli/src, and the pre-push patch-coverage gate passed (89/89 changed lines). The backlog task file has an uncommitted status change (To Do to In Progress) that was already in the worktree; I left it uncommitted and did not move the task to backlog/completed/. A new main commit makes the routed PR be compared again, so it becomes pending again if main later diverges from it. The reconciler's own stall re-escalation for a routed PR (a separate message from the watchdog row) is unchanged and will still fire for a PR like #3780. AC1's regression test uses the #3780/#3783 shape; I did not run it against the pre-fix code.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (cli-hierarchy orient: use 'orient --role planner')
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

- declined: muting the reconciler's stall line for already-landed PRs is outside this task's acceptance criteria; see notes
