---
id: AISDLC-1710
title: 'Parent upkeep accepts the framework runtime files, never suggests git clean for them, and reports a refusal once'
status: In Progress
assignee: []
created_date: '2026-12-24'
labels:
  - hierarchy
  - bug
dependencies: []
references:
  - pipeline-cli/src/steps/00-5-sync-parent.ts
  - pipeline-cli/src/steps/00-parent-upkeep.ts
  - pipeline-cli/src/hierarchy/dispatch-loop.ts
priority: high
dispatchable: true
---

## Description

**Gap.** In an adopter project the dispatch tick repeatedly sends the planner `parent upkeep refused: Step 0.5: non-backlog untracked files detected in parent`. The list has about 95 files. Most are written by the framework itself: `.claude/memory/`, `artifacts/_orchestrator/` and `artifacts/_governance/`. Two other adopter projects sent the same refusal on 2026-12-24.

**Cause.** `syncParentUntrackedFiles` tolerates two kinds of untracked file: backlog task files and `.ai-sdlc/_decisions/events/`. Any other untracked file is a refusal. `dispatch-loop.ts` adds a progress report on every tick whose upkeep was refused, without comparing it with the last one.

**Effect.**
- The message suggests `git clean -f <file>`. On these files that deletes planner memory, audit logs and evidence.
- The refusal returns before the untracked task files are synced and before the stale-file prune, so neither runs in that project.
- A standalone `/ai-sdlc execute` runs the upkeep inline and refuses to start.
- It does not stop the hierarchy drain: the tick only reports it, and executors check tracked changes only (`assertParentClean`).

Not known: why the reporting project saw no refusal before its restart on 0.56.0. The check itself is unchanged since 0.51.0.

## Context

`cli-context query "parent upkeep untracked files refusal"` returned no knowledge entry. Prior work: AISDLC-825 (tolerates decision events), AISDLC-609 (names the task file pattern) and AISDLC-981 (moved the upkeep into the tick).

## Fix

**Five-step review (requirements first).**
1. Requirement questioned: does an unrelated untracked file have to stop the upkeep? The sync only touches backlog task files, so the developer must state in the PR what the refusal protects. If nothing, delete it and report the files instead.
2. Deleted: the `git clean` suggestion, and the repeated identical report.
3. Simplified: one list of the framework's runtime paths, next to `DECISION_EVENTS_PREFIX`.
4. Accelerated: task file sync and prune run again in the affected projects.
5. Automated: tests cover the tolerated paths and the single report.

## Acceptance Criteria

- [ ] AC-1: untracked files under `.claude/memory/`, `artifacts/_orchestrator/`, `artifacts/_governance/`, `.ai-sdlc/usage/` and `.ai-sdlc/context/` do not cause a refusal, and the task file sync and the prune run. A test covers each path.
- [ ] AC-2: the upkeep never deletes, moves or commits a file under those paths. A test asserts that they are unchanged after a run.
- [ ] AC-3: no message of the upkeep suggests `git clean`.
- [ ] AC-4: the tick reports a refusal once while its reason stays the same, again when the reason changes, and again when it returns after a successful upkeep. The state survives a session restart.
- [ ] AC-5: if the refusal for other untracked files is kept, its message names the files and says that queued work continues; the PR states what the refusal protects.
