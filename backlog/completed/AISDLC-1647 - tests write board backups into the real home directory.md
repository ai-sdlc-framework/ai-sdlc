---
id: AISDLC-1647
title: Tests write board backups into the real home directory
status: Done
priority: low
created_date: '2026-12-16 17:00'
updated_date: '2026-12-16 17:00'
assignee: []
labels:
  - tests
  - bug
dependencies:
  - AISDLC-1644
references:
  - pipeline-cli/src/dispatch/board-recovery.ts
  - pipeline-cli/src/cli/hierarchy.ts
  - pipeline-cli/src/hierarchy/dispatch-loop.test.ts
drift_status: flagged
drift_checked: '2026-12-24'
drift_log:
  - date: '2026-12-24'
    type: post-complete-change
    detail: >-
      Referenced file pipeline-cli/src/dispatch/board-recovery.ts was modified
      after task was completed
    resolution: flagged
  - date: '2026-12-24'
    type: post-complete-change
    detail: >-
      Referenced file pipeline-cli/src/cli/hierarchy.ts was modified after task
      was completed
    resolution: flagged
  - date: '2026-12-24'
    type: post-complete-change
    detail: >-
      Referenced file pipeline-cli/src/hierarchy/dispatch-loop.test.ts was
      modified after task was completed
    resolution: flagged
---

## Problem

`~/.ai-sdlc/board-backups/` on a development machine holds 500 `pipeline-cli-<hash>/` directories, each with one small `<date>.tar.gz` (2.2 MB total; the newest written during a test run on 2026-12-16). `backupDirFor(repoRoot, home = os.homedir())` names the folder after the repo root's basename, so these come from tests that run a dispatch tick with a temporary board, `repoRoot` resolving to the `pipeline-cli` package, and the default `boardBackup` (`cli/hierarchy.ts`, AISDLC-1130) not stubbed. A test must never write outside its temp directory; the count grows with every run.

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 No test writes under the real home directory: tests that run a tick stub boardBackup or pass a temp backup dir
- [x] #2 A guard (test setup or a test) fails when a test run creates anything under the real ~/.ai-sdlc/board-backups
- [x] #3 The existing pipeline-cli-* backup directories are named as safe to delete in the PR body (the PR does not delete them)
<!-- AC:END -->

## Final Summary

## Summary

The tick tests in hierarchy.test.ts now write board backups to a temp directory. A new vitest global setup fails a test run that creates anything under the real ~/.ai-sdlc/board-backups. No production code changed.

## Changes

- pipeline-cli/src/cli/hierarchy.test.ts
- pipeline-cli/src/__test-helpers/board-backups-guard.test.ts
- scripts/vitest-board-backups.global-setup.mjs
- vitest.shared.mjs
- eslint.config.mjs

## Design decisions

The full pnpm test run passed with the guard active. The first lint and format runs failed on the new file (missing from the eslint ignore list) and on vitest.shared.mjs formatting; both were fixed and lint and format:check were re-run clean. pnpm test was not re-run after those two edits.

Guard limits: it ignores entries that look like another checkout's, so that live hierarchies and concurrent test runs do not trip it. A live repository making its first ever backup during a test run would still fail that run. The guard was checked with a temporary HOME (exit 0 with the fix, exit 1 with it removed).

The existing ~/.ai-sdlc/board-backups/pipeline-cli-* directories are named in the PR body as safe to delete and were not deleted.

The task file /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1647/backlog/tasks/AISDLC-1647 - tests write board backups into the real home directory.md has an uncommitted status change to In Progress that was already there. It was left out of the commit.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
