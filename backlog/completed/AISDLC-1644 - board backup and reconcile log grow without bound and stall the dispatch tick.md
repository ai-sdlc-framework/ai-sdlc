---
id: AISDLC-1644
title: Board backup and reconcile log grow without bound and stall the dispatch tick
status: Done
priority: high
created_date: '2026-12-16 16:30'
updated_date: '2026-12-16 16:30'
assignee: []
labels:
  - hierarchy
  - dispatch
  - bug
dependencies: []
references:
  - pipeline-cli/src/dispatch/board-recovery.ts
  - pipeline-cli/src/cli/hierarchy.ts
  - pipeline-cli/src/hierarchy/reconcile-scheduler.ts
  - pipeline-cli/src/hierarchy/pr-rows.ts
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
      Referenced file pipeline-cli/src/hierarchy/reconcile-scheduler.ts was
      modified after task was completed
    resolution: flagged
  - date: '2026-12-24'
    type: post-complete-change
    detail: >-
      Referenced file pipeline-cli/src/hierarchy/pr-rows.ts was modified after
      task was completed
    resolution: flagged
---

## Problem

Observed on 2026-12-16 across the hierarchies on one machine.

1. **The reconcile log never rotates.** The detached `cli-dispatch reconcile --watch` (`reconcile-scheduler.ts`) has its stdout/stderr on `<board>/log/reconcile.log` (opened O_APPEND). On every pass (about once a minute) it prints a full `{"records":[...]}` JSON snapshot of every open PR, about 59 KB each. In arcana-website that made 4.8 GB in about 16 days; 96% of the bytes are these snapshots, 4% are the one-line PR rows (which also repeat the same `route-to-planner` line for the same PRs every pass).
2. **The daily board backup runs inside the tick and tars everything.** `backupBoard` (`board-recovery.ts:244`, called from the tick at `cli/hierarchy.ts:1974`, AISDLC-1130) runs `tar -czf` over the whole board, log included, with a 60 s timeout. The host aborts the tick at 30 s (`$.process.run(node) aborted: still running after 30000ms`), so on a large board the backup never finishes, the tick fails every minute, and the next tick starts the tar again. arcana-website had no backup since 2026-12-12 and its tick failed once a minute.
3. **A killed backup leaks its temp file.** The `catch` that removes `<date>.tar.gz.tmp-<pid>` never runs when the process is killed by SIGTERM: `~/.ai-sdlc/board-backups/ai-sdlc-e6f63131/` holds 8 such files (3 to 13 MB), arcana-website one of 193 MB.
4. **Cross-project effect.** The per-minute gzip of GBs raised machine load to about 20 and pushed other projects' ticks (ai-sdlc's included) past 30 s, so their dispatch module showed `failing` too.

Workaround applied: arcana-website's `reconcile.log` was copied to `~/.ai-sdlc/log-archive/arcana-website/` and truncated in place.

## Fix direction

- Do not print the full records snapshot on every watch pass (print it on change or not at all), and rotate `reconcile.log` by size (the writer must reopen, or log through a rotating file writer instead of a stdout redirect).
- Exclude `log/` (and other append-only telemetry such as `gh-calls.jsonl*`) from the board backup, or bound it.
- Take the backup off the tick's critical path (scheduler, watchdog job, or a detached child), so it cannot exceed the host's run limit; a backup that fails N days running is reported once, not retried every minute.
- Sweep stale `*.tar.gz.tmp-<pid>` files whose pid is not running.

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A `reconcile --watch` running for a week with an unchanged PR set writes no repeated full-records snapshot per pass, and reconcile.log stays under a documented size cap
- [x] #2 The board backup excludes `log/` and append-only call logs; a test asserts the excluded paths are absent from the archive
- [x] #3 The tick never runs tar itself: a slow backup cannot make a tick exceed the host run limit (test with a backup stub that sleeps past 30 s)
- [x] #4 Stale `<date>.tar.gz.tmp-<pid>` files whose pid is not running are removed by the next backup attempt
- [x] #5 A backup that keeps failing is surfaced once (status line or watchdog row) rather than retried every tick
<!-- AC:END -->

## Final Summary

## Summary

Watch-mode reconcile no longer prints the full report, and reconcile.log is capped at 10 MB with one rotated copy. The board backup now runs as a detached child at most once a day from the tick, without logs or call logs. It sweeps stale temp files and shows one status line while it keeps failing.

## Changes

- pipeline-cli/src/dispatch/board-recovery.ts
- pipeline-cli/src/dispatch/board-recovery.test.ts
- pipeline-cli/src/hierarchy/pr-rows.ts
- pipeline-cli/src/cli/dispatch.ts
- pipeline-cli/src/cli/dispatch-reconcile-watch.test.ts
- pipeline-cli/src/cli/hierarchy.ts
- docs/operations/board-recovery.md
- docs/operations/cli-hierarchy.md
- backlog/tasks/AISDLC-1644 - board backup and reconcile log grow without bound and stall the dispatch tick.md

## Design decisions

Build, test, lint and format:check ran before the rebase onto origin/main; the pre-push checks passed after it, with 100% patch coverage. The committed task file carries only the In Progress status change that was already in the worktree; it has not been moved to backlog/completed/. A running reconcile scheduler must be restarted to pick up the change. A transient backup failure is now retried the next day. The backup status line is not in `status --json`. Per-PR rows are still logged every pass, bounded by the size cap.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (cli-hierarchy send: no delivery path from this CLI to 'uds:/tmp/cc-socks/7550.sock' (live socket uds:/tmp/cc-socks/custom.sock): the harness publishes no soc...)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
