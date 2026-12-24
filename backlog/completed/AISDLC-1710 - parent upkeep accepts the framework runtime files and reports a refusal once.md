---
id: AISDLC-1710
title: 'Parent upkeep accepts the framework runtime files, never suggests git clean for them, and reports a refusal once'
status: Done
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

- [x] AC-1: untracked files under `.claude/memory/`, `artifacts/_orchestrator/`, `artifacts/_governance/`, `.ai-sdlc/usage/` and `.ai-sdlc/context/` do not cause a refusal, and the task file sync and the prune run. A test covers each path.
- [x] AC-2: the upkeep never deletes, moves or commits a file under those paths. A test asserts that they are unchanged after a run.
- [x] AC-3: no message of the upkeep suggests `git clean`.
- [x] AC-4: the tick reports a refusal once while its reason stays the same, again when the reason changes, and again when it returns after a successful upkeep. The state survives a session restart.
- [x] AC-5: if the refusal for other untracked files is kept, its message names the files and says that queued work continues; the PR states what the refusal protects.

## Final Summary

## Summary

The parent upkeep now ignores the framework runtime paths and no longer refuses on other untracked files, which it names in a notice instead; the `git clean` suggestion is gone. The tick sends a refusal or notice once while its text is unchanged, and keeps that state in the board loop state.

## Changes

- .gitignore
- docs/operations/backlog-and-execution-reference.md
- docs/operations/cli-hierarchy.md
- docs/operations/transcript-management.md
- pipeline-cli/src/hierarchy/dispatch-loop.ts
- pipeline-cli/src/hierarchy/dispatch-loop.test.ts
- pipeline-cli/src/next-step/init.test.ts
- pipeline-cli/src/steps/00-5-sync-parent.ts
- pipeline-cli/src/steps/00-5-sync-parent.test.ts
- pipeline-cli/src/steps/00-parent-upkeep.ts
- pipeline-cli/src/steps/00-parent-upkeep.test.ts

## Design decisions

The refusal for other untracked files is deleted because it protected nothing the upkeep does; the PR explains this. As a result, a standalone /ai-sdlc execute now starts with stray untracked files in the parent and only warns, so reviewers should confirm that. AC-5 is met by the replacement notice, which names the files and says queued work continues.

The full build, test, lint and format chain passed before the rebase onto the newer origin/main. After the rebase, the pre-push run passed 178 affected test files and 35/35 patch lines. The first push attempt failed on a 30s timeout in src/cli/orchestrator.test.ts (load average about 35). That file passed on its own, and the second push succeeded without any code change.

The task file under backlog/tasks/ still has an uncommitted change (status In Progress) that was there before my work. I left it out of the commit.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
