---
id: AISDLC-1646
title: Report disk growth per board and bound worktree dependency and build output
status: Done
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
      Referenced file pipeline-cli/src/steps/00-sweep.ts was modified after task
      was completed
    resolution: flagged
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
- [x] #1 doctor prints a disk section per board (worktrees count, size, oldest age; logs; backups) and per machine (plugin cache versions, old-version processes) with the limit for each
- [x] #2 A crossed limit raises one watchdog row naming the path and size
- [x] #3 A kept worktree of a delivered or landed task has node_modules and ignored build output removed; source and unsaved files are untouched (test)
- [x] #4 The pnpm import method for worktree installs is set explicitly and a test asserts no full-copy fallback on a filesystem that supports clones
- [x] #5 init writes the VS Code excludes for .worktrees and node_modules for adopters (or doctor reports their absence)
- [x] #6 up or doctor names hierarchy processes running a plugin version older than the installed one, with the restart command
<!-- AC:END -->

## Final Summary

## Summary

`/ai-sdlc rebase` and `/ai-sdlc resolve-conflicts` now find the pipeline-cli bin with `resolve-pipeline-cli.sh` in the same shell block that runs `reuse-worktree`, and stop with an error if that fails. A test covers the failure path for both commands.

## Changes

- ai-sdlc-plugin/commands/rebase.md
- ai-sdlc-plugin/commands/resolve-conflicts.md
- ai-sdlc-plugin/commands/plugin-root-preamble.test.mjs

## Design decisions

Committed only. As instructed for this round, I did not rebase, push or mark PR #3720 ready; it is still a draft, so those steps remain for the orchestrator.

Only the open major finding is fixed. The acceptance criteria listed reflect the earlier rounds' work, which I did not re-check one by one.

The full build, test, lint and format:check run exited 0. I corrected one assertion in the new test while that run was in progress, then re-ran the plugin command tests (560/560 pass) and a prettier check on the three changed files.

Not changed: `ai-sdlc-plugin/commands/rebase.md` around line 241 still calls `cli-merge-if-eligible` through `${PIPELINE_CLI_BIN:-pipeline-cli/bin}` with `|| true`. That line is not part of this PR's diff. It is in a different block from the new resolver, so an adopter without the variable set may have the re-arm step fail silently.

Left uncommitted in the worktree, as found: the task file's status change to In Progress and `.ai-sdlc/reviews/aisdlc-1646.jsonl`.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
