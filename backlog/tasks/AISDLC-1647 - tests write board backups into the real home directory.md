---
id: AISDLC-1647
title: Tests write board backups into the real home directory
status: In Progress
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
---

## Problem

`~/.ai-sdlc/board-backups/` on a development machine holds 500 `pipeline-cli-<hash>/` directories, each with one small `<date>.tar.gz` (2.2 MB total; the newest written during a test run on 2026-12-16). `backupDirFor(repoRoot, home = os.homedir())` names the folder after the repo root's basename, so these come from tests that run a dispatch tick with a temporary board, `repoRoot` resolving to the `pipeline-cli` package, and the default `boardBackup` (`cli/hierarchy.ts`, AISDLC-1130) not stubbed. A test must never write outside its temp directory; the count grows with every run.

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 No test writes under the real home directory: tests that run a tick stub boardBackup or pass a temp backup dir
- [ ] #2 A guard (test setup or a test) fails when a test run creates anything under the real ~/.ai-sdlc/board-backups
- [ ] #3 The existing pipeline-cli-* backup directories are named as safe to delete in the PR body (the PR does not delete them)
<!-- AC:END -->
