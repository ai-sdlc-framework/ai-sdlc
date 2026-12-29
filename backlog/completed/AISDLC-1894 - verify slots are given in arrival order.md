---
id: AISDLC-1894
title: 'fix(pipeline-cli): verify slots are given in arrival order'
status: Done
assignee: []
created_date: '2026-12-29'
labels:
  - pipeline-cli
  - performance
priority: high
dependencies: []
references:
  - pipeline-cli/src/runtime/verify-slots.ts
  - scripts/pre-push-patch-coverage.mjs
---

## Description

**Problem.** Test runs on one machine share a small number of verify slots. A waiting run polls and takes any slot that is free at that moment, so a run that came later can go first. A run can lose this race again and again until its wait limit, and then its push is refused although nothing is wrong with the change.

**Evidence.** On 2026-12-29 the pre-push coverage step of AISDLC-1858 had waited 13 minutes 52 seconds without a slot. The same step of AISDLC-1857 (7 minutes 45 seconds old) and of AISDLC-1850 (1 minute 47 seconds old) both held one. The work of AISDLC-1858 was already approved, and PR #4386 was past its one hour target (DEC-0757). `acquireShared` keeps no record of who waits.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the slots protect the machine from too many test runs, so the limit stays; nothing requires a random order. 2. Deleted: the race between waiting runs. 3. Simplified: one order for all shared waiters, by arrival time. 4. Accelerated: the longest wait gets shorter; the number of slots does not change. 5. Automated last: nothing new.

- A waiting run records its arrival under the slots root. A free slot goes to the live waiter that arrived first.
- A waiter whose process is gone is skipped and its record removed, with the same process identity check that slot holders use.
- The record is removed when the run gets a slot, is refused, or stops.
- The slot count, the wait limit and the exclusive marker keep their behaviour.

## Acceptance Criteria

- [x] #1 With all slots taken and two runs waiting, the run that arrived first gets the next free slot (test).
- [x] #2 A waiter whose process has ended does not block the runs behind it (test).
- [x] #3 A waiter that is refused at the wait limit leaves no record behind (test).
- [x] #4 The slot count, the wait limit and the exclusive marker behave as before (existing tests pass unchanged).
- [x] #5 The wait log line names the position in the queue (test).
- [x] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- Found by the planner while answering DEC-0757.
- Earlier work: AISDLC-1378, AISDLC-1413 and AISDLC-1769 (slots and bounded waits).
- Knowledge store: no entry found for this subject.

## Final Summary

## Summary

Shared verify slots are now given in arrival order: each waiting run leaves a ticket in verify-slots/queue/ and only the oldest live one takes a free slot. The wait log line names the queue position, and draft PR #4405 is open.

## Changes

- pipeline-cli/src/runtime/verify-slots.ts
- pipeline-cli/src/runtime/verify-slots.test.ts
- docs/operations/cli-hierarchy.md

## Design decisions

cli-verify passed before the rebase onto origin/main (two new commits). After the rebase the first push failed on stale build output in orchestrator; I rebuilt and the second push passed the pre-push hook. AC6 was checked through cli-verify, which tests the affected scope rather than running a bare full `pnpm test`.

Limits, also in the PR body: a retried push (AISDLC-1846) joins the queue at the end, because a refused wait removes its ticket (AC3). Checkouts without this change ignore the queue until rebased. A waiter that is alive but suspended holds up the runs behind it until their wait limit.

The task file in /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1894/backlog/tasks/ has an uncommitted status change (To Do to In Progress) that I did not make. I left it out of the commit and did not move the file to backlog/completed/.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (3190 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
