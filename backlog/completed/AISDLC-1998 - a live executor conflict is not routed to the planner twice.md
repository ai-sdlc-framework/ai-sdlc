---
id: AISDLC-1998
title: 'fix(pipeline-cli): a rebase conflict at the ship step starts its conflict round without the planner'
status: Done
assignee: []
created_date: '2027-01-01'
labels:
  - hierarchy
  - reconciler
priority: high
dependencies: []
references:
  - pipeline-cli/src/hierarchy/reconcile.ts
  - pipeline-cli/src/hierarchy/reenter.ts
  - pipeline-cli/src/hierarchy/playbook.ts
  - pipeline-cli/src/next-step/ship.ts
  - docs/operations/cli-hierarchy.md
---

## Description

**Problem.** On 2027-01-01 #4609 merged while draft PR #4613 (AISDLC-1695.1) was in review, and the two conflicted in three files. The reconciler took `queue-reentry`, and `reenter` answered `in-session`: "the live executor holds the claim; it rebases and ships the conflict in its own session" (AISDLC-1595). That is not what happens. `ship.ts` stops Step 10.5 with cause `rebase-conflict`, and `ai-sdlc-plugin/commands/execute.md` tells the session never to resolve a rebase conflict. The executor wrote a `failed` verdict whose notes start with `rebase-conflict`, and then three things reached the planner:

- the same-head guard had counted the in-session hand-over as an attempt, so the next DIRTY tick was routed as `queue-reentry@2e64810fb... x2`;
- the playbook escalated with "the failure record names no cause (failed)", because the cause is only in the notes;
- the reconciler classed the PR as `unowned`, because its claim had ended without a done verdict.

The planner then sent `reenter 4613 --executor-round` by hand, which is the round the machine should have started.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a person is needed for a conflict that a conflict round cannot resolve, not to start the round. 2. Deleted: the planner step between a `rebase-conflict` stop and its first conflict round. 3. Simplified: the existing `reenter` executor round is used; no new kind of round. 4. Accelerated: the round starts on the next tick. 5. Automated last: the start that the planner did by hand.

- The failure record of a `rebase-conflict` stop carries that cause in a field, and the playbook reads the field.
- When a task failed with cause `rebase-conflict` and its open PR is DIRTY, the machine starts one conflict round for that head, instead of the `unowned` route and the escalation.
- A hand-over to a live executor (`in-session`) does not count as an attempt for the same-head guard. While that claim is live, the PR is not routed to the planner for the conflict.
- A second `rebase-conflict` stop on the same head goes to the planner, as today.
- Correct the comment and the note in `reenter.ts` that say the live executor resolves the conflict.

## Acceptance Criteria

- [x] #1 A test replays the #4613 history and shows one conflict round started, with no route to the planner and no escalation.
- [x] #2 A test shows that a second `rebase-conflict` stop on the same head is routed to the planner once.
- [x] #3 A test shows that a failure with another cause, and a draft PR with no verdict at all, keep today's route.
- [x] #4 A test shows that the failure record of a `rebase-conflict` stop names the cause in a field.
- [x] #5 `docs/operations/cli-hierarchy.md` describes the automatic conflict round and its limit of one per head.
- [x] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** The landing record, the verdict and the escalation file of AISDLC-1695.1, read by the planner on 2027-01-01.
- **Related.** AISDLC-883 (the same-head guard) and AISDLC-1595 (the in-session hand-over).
- **Knowledge.** DEC-0384 covers a loop guard release for one task; no entry covers this case.

## Final Summary

## Summary

A rebase-conflict stop on a task PR now leads to one automatic conflict round per head, started after the live run ends, with no planner route or escalation. A second stop on the same head is routed to the planner once.

## Changes

- pipeline-cli/src/hierarchy/reconcile.ts
- pipeline-cli/src/hierarchy/reenter.ts
- pipeline-cli/src/hierarchy/playbook.ts
- pipeline-cli/src/cli/hierarchy.ts
- pipeline-cli/src/workflow/execute-host.ts
- pipeline-cli/src/hierarchy/conflict-round.test.ts
- pipeline-cli/src/hierarchy/reconcile.test.ts
- pipeline-cli/src/next-step/next-step.test.ts
- docs/operations/cli-hierarchy.md

## Design decisions

Behaviour change to AISDLC-1595: while a run holds the claim, the reconciler now starts nothing and records no loop-guard entry; the round starts on the first tick after the run ends. The record names the cause only if the executor passes the stop's cause to `complete --cause`, as executor.md already instructs. A stop with no open PR still escalates. cli-verify ran in affected scope and passed before the final rebase onto origin/main. The first push failed on a 30 s timeout in pipeline-cli/src/cli/orchestrator.test.ts under high load; that test passed alone and the second push passed, with patch coverage 55/55. The task file's In Progress status change is left uncommitted in the worktree.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (5384 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
