---
id: AISDLC-1967
title: 'fix(pipeline-cli): the watchdog restarts a reconcile scheduler that runs an old build'
status: In Progress
assignee: []
created_date: '2026-12-29'
labels:
  - dispatch
  - watchdog
priority: high
dependencies: []
references:
  - pipeline-cli/src/hierarchy/watchdog-restarts.ts
  - pipeline-cli/src/hierarchy/watchdog-restarts.test.ts
  - pipeline-cli/src/hierarchy/code-build.ts
  - pipeline-cli/src/hierarchy/reconcile-scheduler.ts
---

## Description

**Problem.** The reconcile scheduler of this repository ran for 24 hours on the build of 2026-12-28 while newer builds were on disk. It classifies pull requests next to the dispatch tick, which runs the current build, so the two disagree. #4479 and #4453 were routed to the planner as `cancelled-or-infra` although the build on disk already held the fix for that state (AISDLC-1966, landed).

**Cause.** `detectBadComponents` should restart a scheduler that started before the build on disk (AISDLC-1527). `defaultBuildWrittenAtMs` returns undefined when `deps.binPath` is not set, and `defaultHierarchyDeps` never sets it. The check is skipped on every run and nothing reports that. The tests pass because they inject `buildWrittenAtMs`.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a restart is needed when the code differs, not when a file is newer. 2. Deleted: `defaultBuildWrittenAtMs` and the start time comparison. 3. Simplified: use the build comparison that `status` already prints as OLD CODE (`codeState`). 4. Accelerated: a fix reaches the scheduler without a manual restart. 5. Automated last: the restart exists already; no new automation.

- Report the scheduler as bad when `schedulerStatus` says its code is another build than the one on disk. Remove `defaultBuildWrittenAtMs`, `defaultProcessStartedAtMs` and their readers when nothing else uses them.
- Do not restart it while the build on disk is still being written: act only when two watchdog runs in a row read the same build on disk. A scheduler started during a rebuild exits at once with a missing module.
- Keep the 30 minute cooldown and the restart limits as they are.

**Not in this task.** The webhook receiver, which also shows OLD CODE; its restart rule is about delivered events.

## Acceptance Criteria

- [ ] #1 With the default dependencies of the CLI (no `binPath`, no injected reader), a live scheduler whose recorded build differs from the build on disk is reported bad and restarted (test).
- [ ] #2 A scheduler on the same build is not restarted, also when the files on disk are newer than the process (test).
- [ ] #3 No restart happens while the build on disk differs between two consecutive watchdog runs (test).
- [ ] #4 A dead scheduler pid is still restarted at once (test).
- [ ] #5 The component table in `docs/operations/cli-hierarchy.md` states the new evidence.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Evidence.** On 2026-12-29 at 22:57 MST pid 93209 (`cli-dispatch reconcile --watch`) had run since 2026-12-28 22:18 and the build was from 22:11 that evening. `detectBadComponents` with the default dependencies returned no scheduler finding, and `binPath` was undefined.
- **Two answers for one head.** #4453 at 328d5ce61 read `cancelled-or-infra` at 05:52:44Z and `pending` at 05:52:47Z.
- **The rebuild race.** A manual restart at 22:58 MST met a rebuild. The new process exited with `Cannot find module .../dist/hierarchy/webhook-secret.js`, and the watchdog started it again at 22:58:37.
- **Knowledge store.** `cli-context query` returned no entry for this subject.
- **Control.** The documented restart starts to work as written, so no control is loosened (class a).
