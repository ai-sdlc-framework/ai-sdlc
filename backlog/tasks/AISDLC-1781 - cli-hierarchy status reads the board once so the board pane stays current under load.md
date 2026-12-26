---
id: AISDLC-1781
title: 'fix(pipeline-cli): cli-hierarchy status reads the board once so the board pane stays current under load'
status: To Do
assignee: []
created_date: '2026-12-26'
labels:
  - pipeline-cli
  - hierarchy
  - bug
priority: high
dependencies: []
references:
  - pipeline-cli/src/hierarchy/status.ts
  - pipeline-cli/src/dispatch/board.ts
  - pipeline-cli/src/hierarchy/reconcile.ts
  - docs/operations/cli-hierarchy.md
---

## Description

**Problem.** Under host load `cli-hierarchy status --json` runs past the 30 s limit of the dispatch host, so the host reports the command as unusable and the board pane goes stale. The command itself succeeds; it is only slow.

**Measured on 2026-12-26.** One run took 47 s at load 52 on 12 cores and used 4.6 s of CPU time (2.9 s user, 1.7 s system). A CPU profile of that run, in wall time: 8.2 s in `listBoard`, of which 7.7 s in `buildDependencyGraph` parsing backlog files; 10 s in child processes; 8.3 s in file reads; 3.8 s in `readGhCalls`; 2.6 s in `listLanding`. The checkout has about 1,900 backlog files and 1,972 landing records. A second, much smaller board took 24 s and 33 s under similar load, so board size is not the only cost.

**Cause in the code.** `readHierarchyStatusUnscoped` calls `listBoard` twice, for the blocked list and for the waiting list, and each call can build the dependency graph again. `status` also reads the gh call log once to prune it and once to report it, and reads every landing record to keep the few that have not landed.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the pane needs current rows and counts; it does not need the same files parsed twice. 2. Deleted: the second `listBoard` call and the second read of the gh call log. 3. Simplified: one board read per status run, shared by its sections. 4. Accelerated: less work per run, so the run fits the limit under load. 5. Automated: a test counts the reads.

- **One board read.** Call `listBoard` once per status run and derive both lists from it.
- **One gh call log read.** Share the parsed log between the prune and the report.
- **Child processes.** List the processes one run starts, and remove any that repeats a call already made in the same run.
- **No change to the limit.** The 30 s limit and the tick interval stay as they are.

## Acceptance Criteria

- [ ] #1 One status run calls `listBoard` once and builds the dependency graph at most once (test).
- [ ] #2 One status run reads the gh call log once (test).
- [ ] #3 The `status --json` output is unchanged for the same board (test).
- [ ] #4 The PR body gives CPU time and wall time before and after on the same board, with the load at the time, and lists the child processes of one run.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Reported by the dispatch session and by a second project on 2026-12-26. Filed by the planner as a routine fix under DEC-0692.
- **Related.** AISDLC-1638 (rows-only status read), AISDLC-1554 (status read that never writes), AISDLC-1550 (status output cut when piped).
- **Knowledge.** `cli-context query` returned no entry on this subject.
