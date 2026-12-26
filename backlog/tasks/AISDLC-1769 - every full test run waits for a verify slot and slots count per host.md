---
id: AISDLC-1769
title: 'fix(pipeline-cli): every machine-run test suite waits for a verify slot, and slots count per host'
status: To Do
assignee: []
created_date: '2026-12-25'
labels:
  - pipeline-cli
  - performance
  - bug
priority: high
dependencies: []
references:
  - scripts/pre-push-patch-coverage.mjs
  - scripts/pre-push-patch-coverage.test.mjs
  - pipeline-cli/src/runtime/verify-slots.ts
  - pipeline-cli/src/runtime/verify-slots.test.ts
  - pipeline-cli/src/steps/verify-commands.ts
  - docs/operations/cli-hierarchy.md
---

## Description

**Problem.** Verify slots exist so that heavy test runs on one computer take turns. Three paths avoid them, and load on a 12-core host reached 25 to 58 on 2026-12-25, which held the executor cap at 0.

- **Pre-push coverage.** `resolveBoardDir` in `scripts/pre-push-patch-coverage.mjs` looks for the board only under the worktree's own `.ai-sdlc/dispatch`. A task worktree normally has none, so the run logs `no board directory; running unslotted`. AISDLC-1186 specified a fallback to the main checkout; it is not there.
- **Refused wait.** `steps/verify-commands.ts` runs the suite unslotted after a refused wait.
- **Several boards.** Slots live in the board directory, so two projects on one host never wait for each other, although `docs/operations/cli-hierarchy.md` says slots are per machine.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: one host has one set of cores, so the limit belongs to the host. 2. Deleted: the board lookup as a condition for taking a slot. 3. Simplified: one slot directory per user and host for every caller. 4. Accelerated: runs that take turns finish sooner than runs that compete. 5. Automated: a test fails when a caller finds no slot directory.

- **One place.** The slots live in one directory per user on the host, not in a board. A test can point it elsewhere. Slot count, exclusivity, stale reclaim and the holder message stay as they are.
- **Pre-push coverage** takes a slot from a linked worktree, with or without a board.
- **Refused wait.** A verify run whose wait is refused reports the holder and fails as retryable. It does not run unslotted.
- **Unwritable slot directory.** The run continues unslotted and says so in one line, as today.

**Not in this task.** Test commands that an agent types itself; and any change to how many executors may run under load.

## Acceptance Criteria

- [ ] #1 The pre-push coverage run takes a slot when started in a linked worktree that has no board directory (test).
- [ ] #2 Two callers with different board directories on one host wait for the same slots (test).
- [ ] #3 A refused wait does not start the suite, names the holder, and is reported as retryable (test).
- [ ] #4 Stale and pid-less slots are still reclaimed at the new place (test).
- [ ] #5 `docs/operations/cli-hierarchy.md` describes where the slots live and who takes them.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Proposed earlier by the planner and never filed; the operator approved filing it in the planner session on 2026-12-25, after a check of the code on main.
- **Related.** AISDLC-1186, AISDLC-1378, AISDLC-1383, AISDLC-1413 (all done).
