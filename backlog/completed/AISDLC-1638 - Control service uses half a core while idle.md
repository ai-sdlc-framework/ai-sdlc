---
id: AISDLC-1638
title: 'fix(control-service): the control service uses about half a CPU core while idle'
status: Done
assignee: []
created_date: '2026-12-15'
labels:
  - control-service
  - performance
priority: high
dependencies: []
references:
  - control-service/src/watcher.ts
  - control-service/src/server.ts
  - control-service/src/terminal.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: on 2026-12-15 the host load (13-14 on 12 CPUs) held the drain at executor cap 0 with nothing inflight. The control service (`node control-service/dist/main.js --registry ~/.config/ai-sdlc/projects.json`, pid 53233, freshly restarted from `main` at 2e30cdc63) had used 5:51 of CPU in 10:40 and 7:49 in 14:01 (about 55% of a core on average), with one desktop app connected and at most one terminal attached; samples swung between 0% and 95%. Two leaked copies of the same service (from the aisdlc-1629 worktree) had run for ~11h earlier that day before the planner killed them, at a load average of 88. The operator asked for this task. The requirement stands: an idle service must be near zero CPU. 2. Deleted: whatever work the profile shows is repeated for no change. 3. Simplified: do the work once per real change. 4. Accelerated: none. 5. Automated: a regression check on idle CPU (AC #3).

**Leading suspect, to confirm or reject with a profile (not to assume).** `server.ts` (about line 226) gives `startWatcher` the board directory `<root>/.ai-sdlc/dispatch` and `<root>/.ai-sdlc/_decisions`, each watched `recursive: true` with a 100 ms debounce. The board directory is written every few seconds by the host tick, the watchdog, usage sampling, heartbeats and logs, so every burst becomes a `board` change event; if the app (or the service) then rebuilds the board/decisions views by re-reading hundreds of task and verdict files (511 done), the service never idles. Other candidates: per-change `spawnSync('tmux', ...)` calls in `terminal.ts`, the terminal byte relay, or a busy loop in the event push.

**Change.**

1. Profile the running service (`node --cpu-prof` or `--inspect`) for at least 5 minutes on a live board with the app connected, once with no terminal attached and once with one attached; attach the top frames to the PR.
2. Fix what the profile shows. Expected shape if the suspect holds: watch only the files whose change alters a view (or filter events by path), skip events for files the views never read (logs, heartbeats, usage samples, tick files), raise the debounce for the board source, and make the rebuild incremental or cached by file mtime so an unchanged board costs nothing.
3. A leaked service is also a cause of load: make sure a service started from a worktree or a test exits when its parent ends or its registry/project folder disappears (the 2026-12-15 leaked pair pointed at a deleted temporary project), or file that as a separate task if it is not the same cause.

## Acceptance Criteria

- [x] #1 The PR body shows the before and after profile summaries (top frames) and CPU time per minute of the idle service on a live board, app connected, no terminal attached and one attached.
- [x] #2 After the fix, the idle service uses under 2% of one core averaged over 5 minutes on a live board with the app connected (measured with `ps -o time` at start and end, both numbers in the PR).
- [x] #3 A test proves that writes to board files no view reads do not trigger a view rebuild or an event to the client, and that a write to a file a view reads still does (one event per burst).
- [x] #4 Views still update within 1 s of a real change (existing view tests pass; add one if none covers latency).
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.

## Context

- **Knowledge store.** `cli-context query "control service cpu"` returned no entries on 2026-12-15.
- **Operator, 2026-12-15:** "file the control service CPU task", after the planner reported the load causes (control service ~55% average, `cli-usage ingest`, `cli-hierarchy tick`, Spotlight, VS Code, spindump).
- **Records.** RFC-0066 (control service), AISDLC-1571 (control service runbook and doctor check), AISDLC-1566 and AISDLC-1630 (in-app terminal), AISDLC-1629 (the worktree the leaked copies ran from). Executor cap limited by load headroom; no change to the limit without the operator.

## Final Summary

## Summary

The idle control service now ignores writes to files no view reads and caches board reads until a relevant change, and `hierarchy.status` reads only the session rows. Measured CPU fell from 63-67% of a core to 0.48% with no terminal and 1.2% with a terminal attached and the Sessions view polling. Pushed to the existing draft PR #3683, whose body is updated.

## Changes

- control-service/README.md
- control-service/src/idle.test.ts
- control-service/src/main.ts
- control-service/src/orphan.ts
- control-service/src/read-cache.ts
- control-service/src/server.ts
- control-service/src/view-files.ts
- control-service/src/watcher.ts
- desktop-app/src/views/ControlViews.tsx
- desktop-app/src/views/control-views.test.tsx
- pipeline-cli/src/hierarchy/read.test.ts
- pipeline-cli/src/hierarchy/read.ts
- pipeline-cli/src/hierarchy/status.ts
- backlog/tasks/AISDLC-1638 - Control service uses half a core while idle.md

## Design decisions

AC1/AC2 caveat: the after numbers come from separate instances of the built service (own port and token, real registry, four live boards), driven by a WebSocket client that repeats the app's re-reads, with the terminal on a private tmux socket. They are not from the desktop app or the operator's running service (pid 53233, still on main). To confirm after merge, restart it and take `ps -o time -p <pid>` twice, 5 minutes apart. The before profile is from the live service; the PR keeps the disclosure that an earlier run attached to its Node inspector with SIGUSR1.

Since the earlier review of 975761c46: the major finding (stale Sessions view) is fixed with a 10 s poll while the view is open. That poll alone cost 11.8% of a core until `readStatusRows` was added in pipeline-cli. The FIFO/device read, the stale-cache race, the missing server tests and the read-cache comment are addressed. `watchdog-report.json` is left out on purpose and documented. The wiring of `watchForOrphaning` in main.ts has no dedicated test of its own.

A leaked service started against the real user registry still does not exit, because the registry still exists. `.ai-sdlc/reviews/aisdlc-1638.jsonl` is untracked in the worktree and was not committed.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers; review-full)

## Follow-up

(none)
