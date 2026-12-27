---
id: AISDLC-1764
title: 'fix(desktop-app): the Decisions screen lists closed decisions by last change and shows their dates'
status: Done
assignee: []
created_date: '2026-12-25'
labels:
  - desktop-app
  - pipeline-cli
  - decisions
  - bug
priority: medium
dependencies: []
references:
  - pipeline-cli/src/cli/decisions.ts
  - pipeline-cli/src/cli/decisions-seam.test.ts
  - pipeline-cli/src/cli/decisions-closed-visibility.test.ts
  - desktop-app/src/views/DecisionsView.tsx
  - desktop-app/src/views/design-fixes.test.tsx
---

## Description

**Problem.** The operator reported on 2026-12-25 that the closed decisions on the desktop Decisions screen load in what looks like random order, and asked for the most recently changed first.

**Fault 1, the order.** `listDecisionsPage` ranks closed decisions with `rankDecisions`, the urgency order made for open ones. A deadline that no longer matters still puts a decision at the top, and the last tie-break is oldest first. On 2026-12-25 the first of 668 closed decisions were DEC-0221 (closed 2026-10-15), DEC-0222 (2026-10-14), DEC-0392 (2026-11-07), DEC-0223 (2026-10-14) and DEC-0022 (2026-10-03).

**Fault 2, the dates.** `openedAt` in `DecisionsView.tsx` reads `metadata.createdAt`, `metadata.creationTimestamp`, `status.openedAt` and `spec.createdAt`. The record keeps the date in `metadata.created`, which it does not read, so the opening date is missing. This is read from the code, not reproduced on the screen. A closed row also asks for the opening date, not for the date the list is ordered by.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: urgency helps to choose what to answer next, so it has no use for a decision that is closed; the operator looks for recent ones. 2. Deleted: urgency ranking of closed decisions. 3. Simplified: `metadata.updated` is already in every record, so no field, setting, sort control or contract change is added. 4. Accelerated: the first page holds the recent decisions, without loading more. 5. Automated: tests hold the order across pages.

- **Order in the service.** `listDecisionsPage` sorts closed decisions by `metadata.updated`, newest first, then by decision id, highest number first. The app cannot do this, because it loads closed decisions in pages. Open decisions keep the `rankDecisions` order, and a call without `state` still lists open decisions first.
- **Dates on the rows.** `openedAt` reads `metadata.created` first and keeps the present fallbacks. An open row shows the age since it was opened. A closed row shows the age of its last change, the same value the list is sorted by, worded so that it cannot be read as the opening date.
- **Side effect, accepted.** A closed decision that gets a later event moves back to the top. That is what "last modified" means.

## Acceptance Criteria

- [x] #1 `listDecisionsPage` with `state: 'closed'` returns decisions by `metadata.updated`, newest first, also when an older one has a timebox (test).
- [x] #2 Decisions with the same `metadata.updated` come in a fixed order, highest id number first, and reading page by page returns each decision once in that order (test).
- [x] #3 The order of open decisions is unchanged, and a call without `state` lists open decisions before closed ones (tests).
- [x] #4 `openedAt` returns `metadata.created` for a record shaped like the real projection, and the present fallbacks still work (test).
- [x] #5 An open row shows its age since opening, and a closed row shows the age of its last change with wording that says so (test).
- [x] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Operator request in the planner session, 2026-12-25; the operator approved one task for both faults.
- **Related.** AISDLC-1703 (paging of open and closed decisions). AISDLC-1745 and AISDLC-1746 change the same screen and must keep this order.
- **Knowledge store.** `cli-context query "decisions screen desktop list order"` returned no entries on 2026-12-25.

## Final Summary

## Summary

`listDecisionsPage` now returns closed decisions by `metadata.updated`, newest first, then by highest id number; the open order is unchanged. The desktop app reads `metadata.created` for the opening date, and closed rows show the age of the last change (`changed 3d ago`).

## Changes

- pipeline-cli/src/cli/decisions.ts
- pipeline-cli/src/cli/decisions-closed-visibility.test.ts
- desktop-app/src/views/DecisionsView.tsx
- desktop-app/src/views/design-fixes.test.tsx

## Design decisions

Draft PR is open. Build ran before the rebase onto origin/main (which brought in AISDLC-1752); test, lint and format also ran before it. The pre-push patch coverage gate passed on the rebased commit (10/10 lines). `backlog-drift check` exited 1 with 44 warning and info findings; I saw no error-level ones. The task file in the worktree has an uncommitted status change to In Progress that was there before I started; I left it out of the commit and did not move the file to backlog/completed/.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (732 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
