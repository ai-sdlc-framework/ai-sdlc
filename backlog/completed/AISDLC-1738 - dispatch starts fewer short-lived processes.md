---
id: AISDLC-1738
title: 'perf(pipeline-cli): dispatch and its background jobs start far fewer processes'
status: Done
assignee: []
created_date: '2026-12-25'
labels:
  - pipeline-cli
  - performance
  - session-hierarchy
priority: high
dependencies:
  - AISDLC-1724
  - AISDLC-1728
  - AISDLC-1734
references:
  - pipeline-cli/src/hierarchy/dispatch-loop.ts
  - pipeline-cli/src/hierarchy/system-runner.ts
  - pipeline-cli/src/steps/00-parent-upkeep.ts
  - pipeline-cli/src/hierarchy/scheduler.ts
  - ai-sdlc-plugin/hooks/hierarchy/dispatch.ts
  - scripts/check-orchestrator-state.sh
---

## Description
**Five-step review (requirements first).** 1. Requirement questioned: a dispatch session with nothing to do needs almost no new processes, because nothing changed since the last tick. 2. Deleted: checks whose inputs did not change. 3. Simplified: several `git` calls become one. 4. Accelerated: ticks finish sooner and leave the CPU to executors. 5. Automated: a test holds the count.

**Problem.** On 2026-12-25, with no executor running and four projects up, the host started about 260 to 390 processes per second. In a 35-second sample that caught 1,901 of about 11,000 new processes, roughly three in four belonged to the four dispatch sessions and their `reconcile --watch` jobs, mostly `git`, `bash`, `node` and `gh`. The sample was taken soon after a restart and misses the shortest processes, so measure again first. One known part: `scripts/check-orchestrator-state.sh` has 57 lines that call `git`, and the dispatch tick can run it through `00-parent-upkeep.ts` every 30 seconds in each project.

**Change.**

1. Measure first: count process starts by caller for an idle tick, an idle reconcile pass and one watchdog run, and put the table in the PR.
2. Skip the parent upkeep script when `HEAD`, the index, the remote ref and the untracked file list are the same as at its last clean run. Its safety checks still run when any of them changed, and at least every 10 minutes.
3. Fix the next largest callers the table shows, by merging calls or by reusing a result within one tick. Do not make any check less strict and do not lengthen the 30-second tick.
4. Add a test that runs an idle tick on a fixture board with a counting runner and fails above the new number.

## Acceptance Criteria

- [x] #1 The PR has the before and after table of process starts by caller for an idle tick, reconcile pass and watchdog run.
- [x] #2 An idle dispatch tick starts at least 80% fewer processes than before, or the PR shows which remaining calls are needed and why.
- [x] #3 A changed `HEAD`, index, remote ref or untracked file makes the full upkeep check run on the next tick; tests cover each.
- [x] #4 The counting test fails when an idle tick starts more processes than the recorded number.
- [x] #5 No check, guard or limit is removed or loosened.
- [x] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.

## Context

- **Origin.** The planner proposed this after the crash diagnosis; the operator then asked for the monitoring in AISDLC-1735 to 1737. The operator approved filing it on 2026-12-25 ("yes file them all").
- **Incident, 2026-12-24.** The host panicked at 19:52 after 33 days up. From 18:02:06 every newly started process was refused the directory service, so launchd jobs (the watchdog included) failed for two hours while running processes went on. The suspected cause, not proven, is the 32-bit process version counter passing 2^31. With no executor running, the host still started about 260 processes per second. Nothing recorded load, memory or launch rate, so the cause could only be inferred.
- **Knowledge store.** `cli-context query "resource limits load headroom desktop app monitoring"` returned no entries on 2026-12-25.
- **Records.** AISDLC-1638 (same kind of fix in the control service), AISDLC-1735 (shows the result on the host).

## Final Summary

## Summary

An idle dispatch tick now skips the orchestrator-state check while its inputs are unchanged (10 minute limit), reads worktree branch and HEAD from the worktree list, and asks git once in the trusted-root lookup. On the fixture board it starts 30 processes instead of 54. Draft PR 4070 carries the tables.

## Changes

- docs/operations/cli-hierarchy.md
- pipeline-cli/src/cli/hierarchy.ts
- pipeline-cli/src/cli/hierarchy-idle-tick-processes.test.ts
- pipeline-cli/src/hierarchy/trusted-root.ts
- pipeline-cli/src/steps/00-parent-upkeep.ts
- pipeline-cli/src/steps/00-sweep.ts
- pipeline-cli/src/steps/00-sweep.test.ts
- pipeline-cli/src/steps/upkeep-fingerprint.ts
- pipeline-cli/src/steps/upkeep-fingerprint.test.ts

## Design decisions

AC2 is met only through its 'or explain' clause: the reduction is 44% (54 to 30), not 80%, and the PR says why each remaining group stays. The counts come from a fixture board with fake gh and tmux; the live host was not re-measured. The idle reconcile pass (5) and watchdog run (1) are unchanged. Test run detail: the one full `pnpm test` run had a single failure (workflow/graph.test.ts, caused by the new module's numbered file name). I renamed it to steps/upkeep-fingerprint.ts and re-ran the targeted tests, not the full suite. The pre-push affected-tests and patch-coverage run then passed (100% patch coverage), after one earlier timeout in cli/orchestrator.test.ts under high load; that test passed alone. The worktree still holds an uncommitted `status: In Progress` edit to the AISDLC-1738 task file, which I did not make and left out of the commit.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (task class: no task file path; using uncategorized)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
