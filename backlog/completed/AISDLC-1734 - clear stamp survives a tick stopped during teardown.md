---
id: AISDLC-1734
title: 'fix(pipeline-cli): clear stamp survives a tick stopped during executor teardown'
status: Done
assignee: []
created_date: '2026-12-24'
labels:
  - pipeline-cli
  - hierarchy
priority: low
dependencies: []
references:
  - pipeline-cli/src/hierarchy/dispatch-loop.ts
  - pipeline-cli/src/hierarchy/loop-canary.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the canary reads the clear stamp to prove an executor was cleared, so a teardown that happened must leave one. 2. Deleted: nothing. 3. Simplified: no new file. 4. Accelerated: nothing. 5. Automated: none.

**Problem.** The main cause of GitHub issue #3618 was fixed by AISDLC-1681.1. One part is left: the clear stamp is written only after the teardown of an executor returns, so a tick stopped in between leaves a removed executor with no stamp. Found by reading the code, not reproduced.

**Change.** First reproduce the gap in a test that stops the tick after the teardown and before the stamp. Then make the next tick write the missing stamp for an executor whose verdict is recorded and whose session is gone. Do not write a stamp before a teardown has succeeded. If the test shows that the gap cannot occur, close the task with that evidence and no code change.

## Acceptance Criteria

- [x] #1 A test stops a tick between teardown and stamp; after the next tick the stamp exists.
- [x] #2 A failed teardown leaves no stamp.
- [x] #3 A normal teardown writes one stamp.
- [x] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Records.** GitHub issue #3618, AISDLC-1681.1 (pull request #3908).

## Final Summary

## Summary

Reproduced the gap (a tick stopped after teardown left no clear stamp) and fixed it: the next tick writes the missing stamp for a recorded verdict whose spawned executor is out of the roster and has no tmux session. Draft PR #4065 is open.

## Changes

- pipeline-cli/src/hierarchy/dispatch-loop.ts
- pipeline-cli/src/hierarchy/loop-canary.ts
- pipeline-cli/src/hierarchy/dispatch-loop-ephemeral.test.ts

## Design decisions

In the full `pnpm test` run, one control-service test (src/sampler.test.ts, 'writes samples with every field while no client is connected') timed out at 5s with host load around 50; the control-service suite passed on rerun and the other packages passed in the first run. The one Prettier warning, in the new test file, was fixed before the commit; format check, that test file (32/32) and the pre-push patch coverage (23/23 lines) passed. Limit: a failed verdict that the playbook re-queued is deleted from the board, so a stamp missed for it is not recovered; the canary does not re-queue its own tasks. The task file at /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1734/backlog/tasks/AISDLC-1734 - clear stamp survives a tick stopped during teardown.md has an uncommitted status change (To Do to In Progress) that I did not make by hand; I left it out of the commit (rebased with --autostash), and it has not been moved to backlog/completed/.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (cli-hierarchy orient: use 'orient --role planner')
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
