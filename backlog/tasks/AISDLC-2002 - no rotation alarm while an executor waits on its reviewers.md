---
id: AISDLC-2002
title: 'fix(pipeline-cli): an executor that waits on its reviewers raises no rotation alarm'
status: To Do
assignee: []
created_date: '2027-01-01'
labels:
  - pipeline-cli
  - hierarchy
  - dispatch
priority: low
dependencies: []
references:
  - pipeline-cli/src/hierarchy/dispatch-loop.ts
  - docs/operations/cli-hierarchy.md
dispatchable: true
---

## Description

**Problem.** When a session is over its context threshold, dispatch asks it to rotate and waits `ROTATE_GRACE_TICKS`. The rotation itself happens at the turn boundary of the session. When the grace ends, `dispatch-loop.ts` files a `session-rotation:<name>` decision unless the state is `busy`. An executor that waits on its reviewer subagents reads as `unknown`, so the alarm is filed although the session works normally and cannot rotate yet.

Seen on 2027-01-01: `ai-sdlc-executor-aisdlc-1906` at 121k of 120k tokens, phase `awaiting-reviewers`, last heartbeat 22:30:13Z, review probe results written at 22:30:11Z. DEC-0809 was filed at 22:30:03Z. The catalog holds `session-rotation:` decisions for more than 20 executors; how many of them had this cause was not checked. Each one costs a planner turn and two catalog events, and its text offers a forced restart that would lose a running review.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the alarm exists for a session that could rotate and does not; a session inside a running step is not one. 2. Deleted: the alarm for that case. 3. Simplified: one more condition at the existing check, from data the board already has. 4. Accelerated: nothing. 5. Automated last: no new automation.

- At the grace check, treat an executor as working when its inflight record has a fresh `lastHeartbeat` and the phase `awaiting-reviewers`, whatever the tmux state reads.
- Check first what writes `lastHeartbeat`. If it is written without the session making progress, a fresh heartbeat proves nothing: use a progress signal instead, such as the last change of `currentStep` or of the verdict files.
- Put an upper limit on the wait, so a review that hangs still raises the alarm. Reuse an existing stall limit; add no new setting.
- Update the rotation paragraph in `docs/operations/cli-hierarchy.md`.

**Not in this task.** The context thresholds, the length of the grace, and the rotation itself.

## Acceptance Criteria

- [ ] #1 An over-threshold executor in state `unknown`, in phase `awaiting-reviewers` and with fresh progress, files no decision when the grace ends (test).
- [ ] #2 The same executor with stale progress, or past the upper limit, files exactly one decision (test for each).
- [ ] #3 An over-threshold executor without an inflight task, and a planner, behave as before (test).
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** DEC-0692: the planner files a class (a) fix at once after a duplicate check; no open task covers this.
- **Related.** AISDLC-1448, AISDLC-1793 and AISDLC-1770 (completed) built the grace, the written-handoff case and the withdrawal. Earlier decisions of the same kind: DEC-0456, DEC-0465, DEC-0804.
