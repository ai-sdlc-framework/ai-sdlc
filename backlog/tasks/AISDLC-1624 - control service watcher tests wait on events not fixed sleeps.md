---
id: AISDLC-1624
title: 'test(control-service): watcher and event tests wait for a condition instead of fixed sleeps'
status: In Progress
assignee: []
created_date: '2026-12-14'
labels:
  - control-service
  - test
  - fix
priority: high
dependencies: []
references:
  - control-service/src/events.test.ts
  - control-service/src/projects.test.ts
  - control-service/src/board-evidence.test.ts
  - control-service/src/watcher.ts
dispatchable: true
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the control-service tests must give the same result on every run. Today they do not. AISDLC-1611 (verdict 2026-12-14) found that `pnpm test` fails only in control-service, in the events, projects and board-evidence watcher tests: a different test fails on each run, and 2 to 4 of them fail on main without the task branch. That blocked an unrelated task (the tmux guard) from opening its PR. 2. Deleted: nothing in `watcher.ts` changes unless a test shows a real defect; no retry wrapper and no `retry:` option on the suite (that hides the race instead of removing it). 3. Simplified: the tests prove "exactly one event" by sleeping a fixed time after the expected event (`events.test.ts:74`, `:91`; `projects.test.ts:83`) and settle the fixture with a 500 ms loop (`events.test.ts:49`). On a loaded machine (load 13 to 83 on 12 CPUs during a drain, 2026-12-14) the file system reports writes late, so a late event from an earlier step lands inside a later test's window, or the 700 ms window ends before a coalesced event arrives. Each test gets its own fresh watched directory (or its own service) so no earlier write can arrive in its window, and a "nothing else arrives" check waits for the watcher's quiet period from a value it exposes (`debounceMs` plus a margin derived from it), not a literal. 4. Accelerated: none. 5. Automated: none.

**Change:**
- `events.test.ts`, `projects.test.ts`, `board-evidence.test.ts`: no test reads events produced by another test's writes; settle and "no more events" waits derive from the configured debounce instead of literal 500/600/700 ms values.
- If isolating the tests shows a real watcher defect (an event lost or duplicated, not just late), fix it in `watcher.ts` and add a test naming it.

## Acceptance Criteria

- [ ] #1 `pnpm --filter @ai-sdlc/control-service test` passes 20 consecutive runs on this machine while a load generator keeps load above the CPU count (for example `yes > /dev/null` on every core); the PR body pastes the loop command and its pass count.
- [ ] #2 No literal sleep longer than the watcher's debounce remains in the three test files; each remaining wait is `until(...)` or derived from `debounceMs`.
- [ ] #3 Each test that counts events starts from a state no other test writes to (its own directory or service).
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "control-service watcher flaky tests"` returned no entries on 2026-12-14.
- **Evidence:** AISDLC-1611 failure verdict (`.ai-sdlc/dispatch/failed/AISDLC-1611.verdict.json`): "A different test fails on each run, and 2-4 fail on main without this branch." Draft PR #3610 (the tmux guard) is waiting on this.
- **Related:** AISDLC-1611 is re-entered once this lands.
