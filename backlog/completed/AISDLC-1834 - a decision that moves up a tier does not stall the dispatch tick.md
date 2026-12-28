---
id: AISDLC-1834
title: 'fix(decisions): a decision that moves up a tier does not stall the dispatch tick'
status: Done
assignee: []
created_date: '2026-12-28'
labels:
  - decisions
  - hierarchy
  - pipeline-cli
priority: high
dependencies: []
references:
  - pipeline-cli/src/decisions/escalation-chain.ts
  - pipeline-cli/src/decisions/escalation-chain.test.ts
---

## Description

**Problem.** When the time limit of a decision lapses, the dispatch tick that moves it up a tier can run past the 30 second host limit and is aborted. The next tick starts the same work again, so ticks fail in a row until one gets through.

**Evidence.** On 2026-12-28 the ticks started at 06:59:52Z and 07:00:51Z were aborted in the step `promotions`. The tick started at 07:01:51Z took 50.1 s, of which `promotions` took 35.2 s; the median of that step is between 0.1 and 0.4 s in every hour since 2026-12-27T00Z. It wrote the moves of DEC-0706 and DEC-0707 at 07:02:25Z, about 34 s after the tick started. Earlier peaks of the step: 33.6 s, 29.1 s and 54.8 s in the hours 12-27T23Z, 12-28T02Z and 12-28T03Z.

**Cause.** `readRemoteTierMoves` runs one `git show` process for every `routing-changed` event on `origin/main` and on the open sync branch. `origin/main` holds 248 of them, and the number only grows. One call took 27.2 s by hand at a load average of 47 on 12 cores. Only 4 of the 248 files belong to the two decisions that were due.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the check only has to know the earlier moves of the decisions that are due now (AISDLC-1343). 2. Deleted: the reads of every other decision's events. 3. Simplified: the event file name already holds the decision id, so the name list is enough to choose the files. 4. Accelerated: the number of processes follows the due decisions, not the whole history. 5. Automated: nothing new.

- Pass the ids of the due decisions to `readRemoteTierMoves` and read only the `routing-changed` files whose name holds one of those ids as a whole field (`__DEC-NNNN__`). File names from the older log carry the same field.
- Keep the two refs, the skip of a missing ref, and the skip of an unreadable file.
- Do not change when a decision is due, which tier it moves to, the 30 second limit or the tick period.

## Acceptance Criteria

- [x] #1 A test with many `routing-changed` events of other decisions on the remote ref shows that only the files of the due decisions are read.
- [x] #2 A test shows that a move which is on `origin/main` or on the sync branch, but missing locally, is still not repeated (AISDLC-1343).
- [x] #3 A test shows that an id which is the start of a longer id does not match the longer one.
- [x] #4 The PR body gives the time of one call before and after on this repository's own event log.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Found by the planner after dispatch reported three failed ticks in a row, 2026-12-28 (`TICK-1798441343827`).
- **Authority.** Class (a) fix, filed at once under DEC-0692 after a check of open and completed tasks.
- **Dependency limits.** The 30 second limit belongs to the host. This task does less work inside it; it adds no throttle, delay or cap.
- **Not covered.** Ticks are also slow in general under load, spread over many steps. AISDLC-1830 removes one source of that load.
- **Related.** AISDLC-1343 added the read, AISDLC-1681.1 moved other slow parts out of the tick.
- **Knowledge store.** `cli-context query` was run on 2026-12-28 and returned no entry.
- **Control.** The rules for moving a decision and its audit record stay the same, so no control is weakened.

## Final Summary

## Summary

The dispatch tick now reads only the remote `routing-changed` files of the decisions that are due, not every one. On this repository's event log one call went from 15.9-18.1 s to 0.8-1.1 s. Draft PR #4306 is open.

## Changes

- pipeline-cli/src/decisions/escalation-chain.ts
- pipeline-cli/src/decisions/escalation-chain-promote.test.ts

## Design decisions

`pnpm build`, `test`, `lint` and `format:check` passed before the rebase onto origin/main and were not re-run in full after it; the pre-push patch-coverage gate passed on the rebased commit (6/6 lines). The first push was rejected by that gate because `pipeline-cli/src/cli/orchestrator.test.ts` ('runs N ticks when --max-ticks is set') timed out at 30 s with load average near 50. That file is not touched here; it passed alone (30/30) and the second push succeeded. The commit and PR scope is `pipeline-cli` because commitlint rejects `decisions`. The new tests are in `escalation-chain-promote.test.ts`, next to the existing AISDLC-1343 tests. The task file in the worktree has an uncommitted status change (To Do to In Progress) that was there before I started; I left it out of the commit.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (2491 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
