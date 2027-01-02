---
id: AISDLC-1992
title: 'fix(dispatch): reprioritize changes the claim order or says that it cannot'
status: Done
assignee: []
created_date: '2026-12-31'
labels:
  - pipeline-cli
  - dispatch
  - rfc-0062
priority: medium
dependencies: []
assumes:
  - RFC-0062
references:
  - pipeline-cli/src/dispatch/ranking.ts
  - pipeline-cli/src/dispatch/board.ts
  - docs/operations/cli-hierarchy.md
dispatchable: true
---

## Description

**Problem.** `cli-dispatch reprioritize <id> --priority <n>` prints `ok: true` and changes nothing. The default ranking (`effective-priority`) takes the priority from the task file; `buildRankKeys` reads the number on the manifest only when the task is not in the backlog graph. On 2026-12-31 the planner set AISDLC-1979 to 1 and AISDLC-1986 to 2: `peek --order` still listed AISDLC-1986 second and AISDLC-1979 eleventh. The help text says "lower claims first".

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the planner needs a quick reorder without a pull request for each task. 2. Deleted: nothing. 3. Simplified: a number set on purpose by `reprioritize` wins over the task file for that one manifest. 4. Accelerated: no filing PR to reorder the queue. 5. Automated last: no new automation.

- `reprioritize` marks the manifest so the ranking can tell a number set on purpose from the one copied at enqueue. Only a marked number overrides the priority of the task file.
- The mark survives a resume and a requeue. Wave and dependencies keep their meaning.
- The command prints the new place of the task in the claim order.

## Acceptance Criteria

- [x] #1 In the default mode, a task marked 0 by `reprioritize` is listed before a `high` task of the same wave (test).
- [x] #2 A manifest number copied at enqueue does not override the priority of the task file (test).
- [x] #3 The mark is kept after a resume and a requeue (test).
- [x] #4 The output names the new place in the claim order, and the help text and docs match.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Operator request of 2026-12-31 to run work that saves tokens and time first. DEC-0692: a class (a) fix is filed at once after a duplicate check. DEC-0386 set the ranking.

## Final Summary

## Summary

`cli-dispatch reprioritize` now marks the manifest (`priorityPinned`), so the number set on purpose wins over the task file under the default ranking. It also prints `claimPosition` and `eligibleCount`, or the reason the task is held.

## Changes

- pipeline-cli/src/dispatch/ranking.ts
- pipeline-cli/src/dispatch/board.ts
- pipeline-cli/src/dispatch/reprioritize.ts
- pipeline-cli/src/dispatch/types.ts
- pipeline-cli/src/dispatch/ranking.test.ts
- pipeline-cli/src/cli/dispatch.ts
- pipeline-cli/src/cli/dispatch.test.ts
- spec/schemas/dispatch-manifest.v1.schema.json
- reference/src/core/generated-schemas.ts
- docs/operations/cli-hierarchy.md

## Design decisions

The number keeps the manifest scale: 0 is critical, 1 high, 2 medium, 3 low. Wave still goes first, and inside one band critical-path length, age and id decide, so `1` ties with `high` tasks rather than jumping ahead of them. The budget-pressure floor still reads the task file priority, and a task with an open PR is still claimed first. Rebased over AISDLC-1982 (#4637) with one import conflict in reprioritize.ts; its removal of the dependency copy is kept. The full cli-verify run was on the tree before the last rebase, which only added a decision-log commit; the pre-push gates passed on the pushed commit. The task file /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1992/backlog/tasks/AISDLC-1992 - reprioritize changes the claim order.md has an uncommitted status change (To Do to In Progress) that I did not make. I left it unstaged and did not move the task to backlog/completed/.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (9643 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
