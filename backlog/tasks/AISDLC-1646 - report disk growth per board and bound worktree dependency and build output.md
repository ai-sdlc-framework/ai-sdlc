---
id: AISDLC-1646
title: Report disk growth per board and bound worktree dependency and build output
status: In Progress
priority: medium
created_date: '2026-12-16 17:00'
updated_date: '2026-12-16 17:00'
assignee: []
labels:
  - hierarchy
  - disk
  - doctor
dependencies:
  - AISDLC-1645
references:
  - pipeline-cli/src/dispatch/board-recovery.ts
  - pipeline-cli/src/steps/00-sweep.ts
---

## Problem

Nothing reports how much disk the hierarchy holds, so unbounded growth is found only when something breaks (AISDLC-1644: a 4.8 GB reconcile log). Audit 2026-12-16 on one machine:

- Worktrees dominate: arcana-website 23 GB over 20 worktrees, local-trades 21 GB over 7 (one 17 GB), ai-sdlc 3.1 GB. Each worktree gets its own `node_modules` (about 0.5 to 1 GB as `du` reports) plus build output (`.next/`, `out/`, `dist/`, `src-tauri/target`).
- `node_modules` in worktrees are real directories, not symlinks. pnpm (store `~/Library/pnpm/store/v10`, `package-import-method` unset, so auto) imports by APFS clone on macOS: link count 1, blocks shared with the store until written. So `du` overstates their real cost; build output and generated data are the real per-worktree cost. This is unverified on Linux, where auto falls back to hardlinks or copies.
- Plugin cache: 8 versions kept (1.2 GB); old versions kept serving a board (0.44 webhook, 0.48 scheduler) for weeks until restarted by hand.
- `~/.ai-sdlc/board-backups` 1.5 GB, `~/.ai-sdlc/usage` 377 MB, `.ai-sdlc/pipeline-builds` 697 MB: no stated bound.

## Required behaviour

1. **Disk report**: `doctor` (and a watchdog row) report per board the worktree count, total size and oldest age, the reconcile and other logs, backup size, and per machine the plugin cache versions and the processes still running an old version, each against a stated limit; a limit crossed is one watchdog row, not silence.
2. **Worktree dependency and build output**: when a task reaches `delivered`/`landed` and the worktree is kept for any reason, its `node_modules` and ignored build output are removed (they can be reinstalled), so a kept worktree costs only its source. Measure real use (unique blocks, not `du` per directory) in the report.
3. **pnpm import method**: state and test the intended `package-import-method` for worktree installs (clone where the filesystem supports it, hardlink otherwise), so worktrees never fall back to full copies silently.
4. **Editor**: the VS Code settings that `init` writes exclude `.worktrees/**` and `**/node_modules/**` from watch, search and files (present in this repo; verify adopters get the same).
5. **Plugin versions**: after a plugin update, `up` (or doctor) names any long-running hierarchy process still on an older version and the command to move it; cache versions referenced by no install and run by no process are listed as safe to prune.

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 doctor prints a disk section per board (worktrees count, size, oldest age; logs; backups) and per machine (plugin cache versions, old-version processes) with the limit for each
- [ ] #2 A crossed limit raises one watchdog row naming the path and size
- [ ] #3 A kept worktree of a delivered or landed task has node_modules and ignored build output removed; source and unsaved files are untouched (test)
- [ ] #4 The pnpm import method for worktree installs is set explicitly and a test asserts no full-copy fallback on a filesystem that supports clones
- [ ] #5 init writes the VS Code excludes for .worktrees and node_modules for adopters (or doctor reports their absence)
- [ ] #6 up or doctor names hierarchy processes running a plugin version older than the installed one, with the restart command
<!-- AC:END -->
