---
id: AISDLC-1552
title: "Watchdog restarts dispatch in its own working directory (/ under launchd), then restarts it again on every pass"
status: Done
priority: high
labels:
  - fix
  - hierarchy
  - watchdog
dependencies: []
references:
  - pipeline-cli/src/hierarchy/watchdog-restarts.ts
  - pipeline-cli/src/hierarchy/watchdog-job.ts
  - pipeline-cli/src/hierarchy/restart.ts
  - pipeline-cli/src/cli/hierarchy.ts
  - docs/operations/cli-hierarchy.md
---

## Description

On 2026-12-12 the gap watchdog restarted the dispatch session `ai-sdlc-operator-dispatch` on every pass: `.ai-sdlc/dispatch/watchdog-job.log` held 18 `restarted operator-dispatch` lines, the last pids 3328 -> 40637 at 21:09Z. Each relaunched session ran in `/`, where it has no repository, no board and no pipeline CLI, so the drain was down. The planner's own `cli-hierarchy restart` was refused each time because the watchdog held the restart lock. The loop ended only when the planner restarted dispatch from the project root in the gap between two watchdog locks (21:11:38Z, pid 68432, working directory the project root).

The chain:

1. **The launchd job has no working directory.** `watchdogPlist` (`pipeline-cli/src/hierarchy/watchdog-job.ts`) writes no `WorkingDirectory` key, so `cli-hierarchy watchdog run` runs in `/`. The installed plist `com.ai-sdlc.watchdog.dispatch-8c0ee5cb.plist` confirms it.
2. **The restart passes that directory on.** `defaultHierarchyDeps` (`pipeline-cli/src/cli/hierarchy.ts`) sets `cwd` to `process.cwd()`. The watchdog's `restartHost` (`watchdog-restarts.ts`) calls `hierarchyRestart({ session, lockHolder: 'watchdog' }, deps)`, which launches the session in `deps.cwd`. Measured on the relaunched session: `lsof -d cwd` gives `/`, and tmux gives `pane_current_path` and `pane_start_path` of `/`.
3. **The next pass flags the directory it chose.** The host check in `watchdog-restarts.ts` compares the session's registry `cwd` with `repoRootOfBoard(boardDir)` and restarts on a mismatch. The report gave `working directory / is not the project root /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc`, outcome `restarted`, on every pass.

The restart behaviour shipped in AISDLC-1527 (#3409). What caused the first restart of the chain is not known; after it, the loop sustains itself.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the watchdog must restart a dispatch host that is dead or in the wrong directory (AISDLC-1527); that stands. A session of the hierarchy must run in the project root; that stands too, and it is a property of the board, not of whoever calls the restart. 2. Delete: remove the dependence of a session's working directory on the caller's working directory when a board directory is known. 3. Simplify: one source for the directory, `repoRootOfBoard(boardDir)`, the same value the host check already compares against. 4. Accelerate: nothing to add. 5. Automate: a test runs the watchdog restart with a caller working directory that is not the project root and checks the launch directory; a second repair of the same component with the same evidence is reported, not repeated without end.

- A session launched or relaunched by `cli-hierarchy` (`up`, `restart`, the watchdog's `restartHost`) starts in the project root derived from the board directory, not in the caller's `process.cwd()`, whenever that root can be derived.
- `watchdogPlist` writes `WorkingDirectory` set to the project root, as `scheduled-restart.ts` already does for its job. Check the webhook launchd job (`com.ai-sdlc.webhook.*`) for the same gap and fix it if it relaunches anything.
- When the watchdog restarts the same component for the same evidence on consecutive passes, it stops after a small fixed number and escalates once through the watchdog channel, naming the evidence. A repair that does not change the evidence is not a repair.
- An installed job is rewritten on the next `cli-hierarchy up` or `watchdog install`, so an existing install picks up the working directory without a manual step.

## Acceptance Criteria

- [x] #1 The watchdog's host restart, run with `process.cwd()` of `/` (or any directory that is not the project root) and a board directory under a project, launches the session in the project root (test asserts the directory passed to the launch).
- [x] #2 `cli-hierarchy restart <name> --board-dir <board>` run from a directory that is not the project root launches the session in the project root (test).
- [x] #3 The generated watchdog plist contains `WorkingDirectory` with the project root (test on `watchdogPlist`).
- [x] #4 With a host whose working directory stays wrong after a restart, the watchdog restarts it at most the fixed number of times in a row, then reports one escalation through the watchdog channel and does not restart it again for that evidence (test over consecutive passes).
- [x] #5 An existing installed watchdog job without `WorkingDirectory` is rewritten by `cli-hierarchy up` (test or documented manual check in the PR body).
- [x] #6 The PR body states what was found for the webhook launchd job and what was done.
- [x] #7 `docs/operations/cli-hierarchy.md` states that sessions start in the project root of the board and describes the repeat-restart limit.

## Context

No knowledge entries matched (`cli-context query "watchdog restart working directory launchd project root"`, 2026-12-12). Found by the planner session on 2026-12-12 while restarting dispatch on the operator's instruction; the operator approved filing this task. Related: AISDLC-1527 (introduced the component restart), AISDLC-1551 (the watchdog's false open gaps, which made each pass take up to 150 s), AISDLC-1550 (status output cut at 64 KB).

## Final Summary

## Summary

Watchdog host restarts now launch the session in the board's project root. The watchdog plist carries WorkingDirectory. `cli-hierarchy` commands run outside the project take the project root as their cwd. Restarts for the same evidence now count across recovery rows, so the limit of 2 restarts holds and then escalates once.

## Changes

- pipeline-cli/src/hierarchy/watchdog-job.ts
- pipeline-cli/src/hierarchy/watchdog-restarts.ts
- pipeline-cli/src/cli/hierarchy.ts
- pipeline-cli/src/hierarchy/watchdog-job.test.ts
- pipeline-cli/src/hierarchy/watchdog-restarts.test.ts
- pipeline-cli/src/cli/hierarchy.test.ts
- docs/operations/cli-hierarchy.md
- backlog/tasks/AISDLC-1552 - watchdog restarts dispatch in the launchd working directory and loops.md

## Design decisions

I changed one existing test. The reset-after-recovery test in watchdog-restarts.test.ts used identical evidence across the recovery, which the new same-evidence limit would now escalate, so its second episode uses different evidence. A new test covers the flapping case. The webhook job (AC6) runs `gh webhook forward` with explicit arguments, uses no cwd and launches no sessions, so I left it unchanged. The cause of the first restart in the chain is still unknown. The first commit attempt failed commitlint on the scope, so I recommitted with scope `pipeline-cli`. The backlog task file's claim edit (status In Progress) is included in the commit.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (cli-hierarchy send: no delivery path from this CLI to 'uds:/tmp/cc-socks/7550.sock' (live socket uds:/tmp/cc-socks/custom.sock): the harness publishes no soc...)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
