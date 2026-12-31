---
id: AISDLC-1992
title: 'fix(dispatch): reprioritize changes the claim order or says that it cannot'
status: To Do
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

- [ ] #1 In the default mode, a task marked 0 by `reprioritize` is listed before a `high` task of the same wave (test).
- [ ] #2 A manifest number copied at enqueue does not override the priority of the task file (test).
- [ ] #3 The mark is kept after a resume and a requeue (test).
- [ ] #4 The output names the new place in the claim order, and the help text and docs match.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Operator request of 2026-12-31 to run work that saves tokens and time first. DEC-0692: a class (a) fix is filed at once after a duplicate check. DEC-0386 set the ranking.
