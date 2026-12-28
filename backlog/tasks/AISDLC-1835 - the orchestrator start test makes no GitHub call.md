---
id: AISDLC-1835
title: 'fix(pipeline-cli): the orchestrator start test makes no GitHub call'
status: In Progress
assignee: []
created_date: '2026-12-28'
labels:
  - pipeline-cli
  - tests
priority: high
dependencies: []
references:
  - pipeline-cli/src/cli/orchestrator.test.ts
---

## Description

**Problem.** The test `cli-orchestrator router > start > runs N ticks when --max-ticks is set + flag is enabled` fails with `Test timed out in 30000ms` when the operator machine is busy. The pre-push check then refuses the push, and the developer has to run the whole check again.

**Evidence.** On 2026-12-28 it was the most frequent failing test in the saved command outputs of this machine: 22 failure lines, the next test has 8. AISDLC-1828 lost its push to it at least twice, at 23:14 and in the attempt started at 00:00 MST, and it was the only failure in the second one.

**Cause.** `fakeAdapters` in this file fakes the frontier, the dispatch and the parent branch guard, but not the two filters that look for an open pull request and a running process. A recorded run on main shows six real subprocesses for the one test: four `gh pr list --head ...` calls of about 0.75 s each and two `ps -ax`. Alone the test takes about 3.5 s, nearly all of it these calls. The calls are synchronous.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the test checks that the loop runs N ticks; nothing in it needs GitHub or the process list. 2. Deleted: the four network calls and the two process listings. 3. Simplified: the same fakes that `loop.filters.test.ts` already passes. 4. Accelerated: the test no longer depends on the network or the load of the machine. 5. Automated: nothing new.

- Give `fakeAdapters`, and the hand-written adapters of the other `start` and `tick` tests in this file, the existing `alreadyInFlightOpts` and `openPRExistsOpts` seams with empty answers.
- Remove the raised 30000 ms limit of this one test, so that a later real call shows up as a failure.
- Change no production code.

## Acceptance Criteria

- [ ] #1 The PR body shows, from a recorded run of `src/cli/orchestrator.test.ts`, that no test in the file starts `gh` or `ps`.
- [ ] #2 The test keeps its three assertions and passes with the default time limit.
- [ ] #3 The PR body gives the time of the test before and after.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Found by the planner while it looked into the escalation `AISDLC-1828-1798441591136`, 2026-12-28.
- **Authority.** Class (a) fix, filed at once under DEC-0692 after a check of open and completed tasks.
- **Dependency limits.** This removes GitHub calls that no test needs. It adds no throttle, delay or cap.
- **Not covered.** The waits for the full-scope verify slot, which AISDLC-1830 addresses.
- **Knowledge store.** `cli-context query` was run on 2026-12-28 for the related tick problem and returned no entry.
- **Control.** No check is skipped or loosened; the test keeps its assertions.
