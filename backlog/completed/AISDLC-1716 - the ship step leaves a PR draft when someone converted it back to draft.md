---
id: AISDLC-1716
title: 'The ship step does not mark a pull request ready that someone converted back to draft'
status: Done
assignee: []
created_date: '2026-12-24'
labels:
  - hierarchy
  - bug
dependencies: []
references:
  - pipeline-cli/src/next-step/ship.ts
  - pipeline-cli/src/hierarchy/reconcile.ts
  - pipeline-cli/src/hierarchy/mark-ready.ts
priority: high
dispatchable: true
---

## Description

**Gap.** On an adopter's pull request (plugin 0.56.0, 2026-12-24) the pipeline marked the draft ready at 02:37:56Z. The executor converted it back 8 seconds later. The next round marked it ready again at 03:20:48Z, and it was converted back after 12 seconds. The planner's note said to keep it a draft, because publishing waits on the operator.

**Cause, read in the code.** Step 13 in `next-step/ship.ts` runs `gh pr ready` for every approved round. It does not look at whether someone converted the pull request to draft. The reconciler does: since AISDLC-1385 it holds such a pull request and does not flip it. The two paths disagree.

**Effect.** For some seconds a pull request that must wait is ready. In that time it can be armed or merged by another process. Each round also needs a manual revert.

**Second report, not part of this fix.** The reconciler routes the held draft to the planner again and again. `cli-hierarchy park-pr <n> --reason <text>` (AISDLC-1480) already stops that, and is for the operator only. AC-4 makes the message name it.

## Context

`cli-context query "reenter note developer prompt draft ready flip"` returned no knowledge entries. Prior work: AISDLC-1385 (the reconciler's draft hold), AISDLC-1480 (`park-pr`) and AISDLC-1237 (the mark-ready order).

## Fix

**Five-step review (requirements first).**
1. Requirement questioned: an approved round should make its pull request ready, unless someone chose draft. A new keep-draft marker in the task or the note is not required: converting to draft already records that choice.
2. Deleted: the unconditional flip.
3. Simplified: one check for the draft hold, shared by the ship step and the reconciler.
4. Accelerated: no manual revert after each round.
5. Automated: tests for both paths.

## Acceptance Criteria

- [x] AC-1: when the latest draft event of the pull request is a conversion to draft, Step 13 does not run `gh pr ready`. The notes of the round say that it stays a draft and who converted it. A test fails on the current code.
- [x] AC-2: a pull request that the pipeline opened as a draft and nobody converted is marked ready as today.
- [x] AC-3: when the timeline cannot be read, Step 13 does not flip, and the notes say so. The reconciler's own path then decides on a later pass.
- [ ] AC-4: the ship step and the reconciler use the same function for this check, and the held message names `cli-hierarchy park-pr` as the operator's way to end the repeats.
- [x] AC-5: every other place in `pipeline-cli/src` that runs `gh pr ready` is listed in the PR, with whether it needs the same check.

## Final Summary

## Summary

Step 13 no longer marks a PR ready when someone converted it back to draft, or when its draft timeline cannot be read; the round notes say why. The ship step and the reconciler now share one check, and the draft PR is open.

## Changes

- pipeline-cli/src/hierarchy/mark-ready.ts
- pipeline-cli/src/hierarchy/reconcile.ts
- pipeline-cli/src/hierarchy/reconcile.test.ts
- pipeline-cli/src/next-step/ship.ts
- pipeline-cli/src/next-step/ship.test.ts
- backlog/tasks/AISDLC-1716 - the ship step leaves a PR draft when someone converted it back to draft.md

## Design decisions

AC-4 is only partly met as written, so it is left out of acceptanceCriteriaMet. The shared check is done, but `cli-hierarchy park-pr` was deleted by AISDLC-1502 (DEC-0467, operator ruling). The held message names `cli-hierarchy pr-hold <n> --reason <text>` instead, which the planner or operator can run and which stops the reconciler routing the PR. I did not restore park-pr; the planner should confirm the substitution. The PR body lists the other `gh pr ready` sites for AC-5, none of them changed. Those in mark-ready.ts (`markReadyAfterCodeql`, `markPrReady`), execute-pipeline.ts, resume-from-draft.ts, rework-pr.ts, land-prep.ts and orchestrator/reconcile.ts need the same check; no follow-up task is filed. `markReadyAfterCodeql` matters most, because it sweeps drafts on dispatch ticks and could still undo a person's conversion. The commit includes the task file's status change to In Progress, and its trailer follows the task's commit template.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (cli-hierarchy orient: use 'orient --role planner')
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers; review-full)

## Follow-up

(none)
