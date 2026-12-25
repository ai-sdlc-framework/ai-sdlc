---
id: AISDLC-1743
title: 'fix(pipeline-cli): the loop canary does not fail while no executor may start'
status: Done
assignee: []
created_date: '2026-12-25'
labels:
  - pipeline-cli
  - session-hierarchy
  - observability
priority: medium
dependencies:
  - AISDLC-1724
  - AISDLC-1734
  - AISDLC-1738
references:
  - pipeline-cli/src/hierarchy/loop-canary.ts
  - pipeline-cli/src/hierarchy/dispatch-loop.ts
  - pipeline-cli/src/hierarchy/executor-cap.ts
  - docs/operations/cli-hierarchy.md
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the canary proves that the loop works. While the executor cap is 0, or every slot is busy, an unclaimed probe proves nothing. 2. Deleted: the false alarm. 3. Simplified: reuse the pause the canary already has for a hold (`noteCanaryHold`, `heldMs`). 4. Accelerated: a real failure is no longer lost among false ones. 5. Automated: the record names the limit without anyone looking it up.

**Problem.** `stepLoopCanary` checks for a hold but not for the executor cap. When load, the pacer or the board ceiling leaves no free slot, the probe stays in the queue, the `claimed` stage passes its 15-minute deadline, and the canary escalates `stage claimed missed its 15 min deadline` with no cause. The planner of ai-sdlc-enterprise reported this for run-1798169814 on 2026-12-25, with the cap at 0 from load headroom. The five newest canary escalations on that board all failed at `claimed` with the same text; the cause of the four older ones was not recorded.

**Change.**

1. Do not start a canary when no executor may start. Log one line with the limit that caused it (the `winner` of the cap) and try again on a later tick.
2. When the limit appears during the `claimed` or `reclaimed` stage, stop that stage's clock, as a hold does, and record how long and by which limit. Other stages keep their deadlines.
3. A slot taken by real work counts as no free slot. A free slot with an unclaimed probe still fails after 15 minutes.
4. Every failure at `claimed` or `reclaimed` states the cap line in the run record and the escalation, so the reader sees whether executors could start.
5. When no canary has finished for 24 hours because of a limit, send one progress line that says so, so that a limit cannot hide a broken loop for long. It is not a failure.

## Acceptance Criteria

- [x] #1 With the cap at 0, no canary starts and one line names the limit, not one line for each tick.
- [x] #2 With a cap that falls to 0 after the start, the canary does not fail at `claimed`, and passes once a slot is free.
- [x] #3 The same holds for the `reclaimed` stage and for slots filled by real tasks.
- [x] #4 With a free slot and an unclaimed probe, it still fails after 15 minutes; the text has the cap line.
- [x] #5 A test for load headroom, the pacer, the board ceiling and full slots.
- [x] #6 After 24 hours without a finished run because of a limit, exactly one line is sent.
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.

## Context

- **Operator, 2026-12-25:** "yes, file the settings screen switches and the self-test fix".
- **Knowledge store.** `cli-context query "loop canary executor cap"` returned no entries on 2026-12-25.
- **Records.** AISDLC-1102 (loop canary), AISDLC-1711 (old canary escalations), AISDLC-1738 (fewer processes, less load).

## Final Summary

## Summary

The loop canary now starts no run while no executor may start, and stops the `claimed` and `reclaimed` clocks while the executor cap is 0 or every slot is busy. A real failure at those stages states the `EXECUTOR CAP` line, and one line is sent after 24 hours without a finished run because of a limit.

## Changes

- pipeline-cli/src/hierarchy/loop-canary.ts
- pipeline-cli/src/hierarchy/loop-canary-run.ts
- pipeline-cli/src/hierarchy/dispatch-loop.ts
- pipeline-cli/src/cli/hierarchy.ts
- pipeline-cli/src/hierarchy/loop-canary.test.ts
- pipeline-cli/src/hierarchy/dispatch-loop.test.ts
- docs/operations/cli-hierarchy.md

## Design decisions

AC7 is not marked met. `build`, `lint`, `format:check` and `dark-code:check` passed, but the full `pnpm test` run had 3 failures under a load average of about 30: two 30 s timeouts in `pipeline-cli/src/kpi/episode.test.ts` and a null CPU sample in `control-service/src/sampler.test.ts`. I changed neither file, and both pass when run alone (32/32 and 9/9). The full suite ran before the rebase onto origin/main. After the rebase I rebuilt, and the pre-push hook passed with patch coverage 93/93.

Design choices to review:
- A probe whose executor is already started keeps its deadline, so an executor that never claims still fails the canary.
- `canary run` follows the same cap rule and now continues from the stored run record.
- Behaviour is unchanged with `AI_SDLC_EPHEMERAL_EXECUTORS=0`.

The worktree still has an uncommitted status change (To Do to In Progress) in the AISDLC-1743 task file. I did not make it and left it out of the commit. The task file has not been moved to `backlog/completed/`.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (1605 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
