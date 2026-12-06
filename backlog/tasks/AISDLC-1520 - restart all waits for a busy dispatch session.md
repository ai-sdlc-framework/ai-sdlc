---
id: AISDLC-1520
title: "restart --all waits for a busy dispatch session instead of failing at once"
status: In Progress
priority: high
labels:
  - pipeline-cli
  - hierarchy
  - fix
dependencies: []
references:
  - pipeline-cli/src/hierarchy/restart.ts
  - pipeline-cli/src/cli/hierarchy.ts
  - docs/operations/cli-hierarchy.md
---

## Description

The repair-scope question of the Draft workflow gap watchdog RFC (resolved by the operator on 2026-12-06) schedules a daily `cli-hierarchy restart --all` as a stopgap. Run with nobody watching, it fails whenever the dispatch session is busy at that moment.

`hierarchyRestartAll` (`restart.ts`, "Restart dispatch and every executor") never passes `force`, so a busy dispatch session is refused by `hierarchyRestart` ("refusing to restart ... it is busy, and stopping it would kill its running command"). The refusal lands in `failed[]` and the CLI exits 1. The scheduler and the webhook receiver are restarted first (`restartDispatchServices`), so they are refreshed either way; the dispatch session, whose stale working directory caused the 68-hour stall of 2026-12-03, is not.

**Five-step review (requirements first).**
1. Question: the refusal exists so that a restart never kills the dispatch session's running command. That requirement stands; it is not weakened here.
2. Delete: nothing. `--force` is not used by `--all`.
3. Simplify: `--all` treats a busy dispatch session as it already treats a busy executor: it waits for it to become idle, up to the same wait limit (`--wait-sec`, default 1500 seconds), then restarts it. On timeout it stops nothing, records the session in `failed[]` with the reason, and exits 1 as today.
4. Accelerate: none.
5. Automate: tests for busy-then-idle, busy until timeout, and idle.

Out of scope: restarting the planner (AISDLC-1521) and the job that runs the restart (AISDLC-1522).

## Context

No knowledge entries matched (`cli-context query "hierarchy restart all busy dispatch planner"`). Related: the Draft workflow gap watchdog RFC, repair-scope resolution, AISDLC-1514 (host working directory), AISDLC-1150 and AISDLC-1448 (restarts that lost state).

## Acceptance Criteria
- [ ] #1 `restart --all` with a dispatch session that is busy and becomes idle within the wait limit restarts it and exits 0 (test).
- [ ] #2 With a dispatch session busy for the whole wait limit, nothing is stopped, `failed[]` names the session and the reason, and the exit code is 1 (test).
- [ ] #3 `restart --all` never passes `force`, and a single-session `restart <dispatch>` keeps today's immediate refusal (test).
- [ ] #4 The executors are still restarted when the dispatch wait times out (test).
- [ ] #5 `docs/operations/cli-hierarchy.md` describes the wait.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
