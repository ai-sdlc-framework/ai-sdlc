---
id: AISDLC-1978
title: 'fix(pipeline-cli): watchdog does not log recovered while a new build settles'
status: To Do
assignee: []
created_date: '2026-12-30'
labels:
  - hierarchy
  - watchdog
priority: low
dependencies: []
references:
  - pipeline-cli/src/hierarchy/watchdog-restarts.ts
  - pipeline-cli/src/hierarchy/watchdog-restarts.test.ts
dispatchable: true
---

## Description

**Problem.** The watchdog restarts a scheduler that runs an old build only after two runs saw the same build on disk. While it waits, `detectBadComponents` returns no finding, and `runComponentRestarts` reads that as good: it appends `recovered` with "liveness row is good again" to `watchdog.jsonl`.

Example: restarts for builds A and B failed or were escalated, then build C lands. The first run on C logs a recovery and resets the restart count, although the scheduler still runs A. The 30-minute cooldown and the count for the same evidence limit the effect, so the harm is a false log row and an early reset of the count.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: `recovered` must mean that the component was seen good. 2. Deleted: the false row. 3. Simplified: one extra state, waiting, that is neither bad nor good. 4. Accelerated: nothing. 5. Automated last: no new automation.

- When the scheduler is alive, its recorded build is known, and the build on disk differs but has not settled or cannot be read, `runComponentRestarts` neither restarts the scheduler nor records `recovered`.
- The rule that a rebuild in progress restarts nothing does not change.

## Acceptance Criteria

- [ ] #1 A test with an earlier `failed` or `escalated` scheduler record and a new build on disk finds no `recovered` row after the first run on that build.
- [ ] #2 The same holds when the build on disk cannot be read.
- [ ] #3 Once the scheduler runs the build on disk, the next run records `recovered` once.
- [ ] #4 The test "leaves a scheduler on the same build, however new the files are" asserts that `buildIdOf()` is defined.
- [ ] #5 The existing tests for waiting, cooldown and escalation still pass.

## Context

- Minor finding and suggestion of the review of AISDLC-1967 (PR #4492), in `.ai-sdlc/reviews/aisdlc-1967.jsonl`.
- DEC-0692: the planner files such a fix after a duplicate check.
