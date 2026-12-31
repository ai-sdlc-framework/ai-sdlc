---
id: AISDLC-1982
title: 'fix(pipeline-cli): the queue reads the dependencies of a task live instead of a copy made at enqueue'
status: To Do
assignee: []
created_date: '2026-12-31'
labels:
  - pipeline-cli
  - dispatch
priority: medium
dependencies: []
references:
  - pipeline-cli/src/dispatch/enqueue.ts
  - pipeline-cli/src/dispatch/board.ts
  - pipeline-cli/src/dispatch/reprioritize.ts
  - pipeline-cli/src/hierarchy/dispatch-loop.ts
  - pipeline-cli/src/hierarchy/held-triage.ts
  - pipeline-cli/src/hierarchy/handoff-readers.ts
dispatchable: true
---

## Description

**Problem.** `enqueueTasks` copies the `dependencies` of the task file into `after` of the queued manifest, once. `checkEligibility` then reads only `after`. A later change of `dependencies` on main never reaches the queue:

- **A dependency added:** the task is offered too early. On 2026-12-30 AISDLC-1915 became claimable before AISDLC-1965, although `cli-file task --update` had added the dependency on main. It was repaired by hand with `cli-dispatch dequeue`, `enqueue --after` and `reprioritize`.
- **A dependency removed:** the task stays held. DEC-0521 records a deadlock between AISDLC-1650 and AISDLC-1651 from this, also repaired by hand.

`reprioritizeQueued` derives `after` again only when it is empty, so it repairs neither case for a task that already has one.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the queue needs the current dependencies, not a copy. 2. Deleted: the copy at enqueue and the derivation in `reprioritizeQueued`. 3. Simplified: one function gives the prerequisites of a queued task, and every reader uses it. 4. Accelerated: a file is read at most once per eligibility pass. 5. Automated last: no sync step is added to `cli-file`, because nothing is left to sync.

- Add one function that returns the prerequisites of a queued manifest: the order written explicitly in the brief or with `enqueue --after`, plus the current `dependencies` of its task file.
- Use it in `checkEligibility` and in the other readers of `after`: `computeBlockers`, `held-triage` and `handoff-readers`.
- `enqueueTasks` stores only the explicit order. Today an explicit `after` replaces the dependencies; with this change both apply.
- When the task file cannot be read, hold the task and name the file in the reason; do not treat it as a task without dependencies.
- Manifests already queued hold copied ids that look like an explicit order. Decide how they lose a removed dependency, and state it in the PR body.
- Keep the rules for tasks on one open PR (AISDLC-1717) and for tasks done on main (AISDLC-1341).

## Acceptance Criteria

- [ ] #1 A dependency added to the task file after enqueue holds the queued task, with the reason naming it (test).
- [ ] #2 A dependency removed from the task file after enqueue no longer holds a task enqueued with this change (test).
- [ ] #3 An explicit `after` and the dependencies of the file both hold the task (test).
- [ ] #4 An unreadable task file holds the task and the reason names the file (test).
- [ ] #5 The blocker lines, held triage and the handoff name the same prerequisites as the claim check (test).
- [ ] #6 The tests for tasks on one open PR and for tasks done on main still pass.
- [ ] #7 The PR body states how manifests queued before this change are handled.
- [ ] #8 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** DEC-0692: the planner files a class (a) fix at once after a duplicate check. A search of the open tasks found none that covers this.
- **Earlier cases.** DEC-0521 (removed dependency) and DEC-0167 (`after` edited by hand in 14 manifests because no command existed).
- **Origin of the copy.** AISDLC-1027 added it so the board does not offer a claim that the executor preflight refuses.
- **Checked** on 2026-12-31 by reading the code on main at 3fee7e4a4.
