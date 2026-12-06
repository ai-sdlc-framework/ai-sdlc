---
id: AISDLC-1521
title: "restart --all can include the planner when it is idle and its handoff is proven"
status: Done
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

The repair-scope question of the Draft workflow gap watchdog RFC (resolved by the operator on 2026-12-06) schedules a daily `cli-hierarchy restart --all` as a stopgap for state that only a restart clears. `hierarchyRestartAll` leaves the planner alone ("The planner is left alone"), so the planner process keeps the plugin build and hooks module it started with. Context rotation (DEC-0455) clears the planner's context, not its process.

**Five-step review (requirements first).**
1. Question: the planner is skipped because restarting a busy planner lost unrecorded state (AISDLC-1150, AISDLC-1448). That requirement stands: no unrecorded state is lost to a restart.
2. Delete: nothing. The default `restart --all` is unchanged, so a planner that runs it is never restarted by its own command.
3. Simplify: one flag, `--include-planner`. With it, `--all` also restarts the planner, last, under the rules a single-session `restart <planner>` already applies without `--force`: not busy, and its handoff proven (`checkHandoffProof`). When a rule is not met, or an operator question is pending in the planner session, the planner is left running and named in `skipped[]` with the reason; that is not a failure and does not change the exit code. `--force` is never applied.
4. Accelerate: none.
5. Automate: tests for each outcome.

DEC-0455 is untouched: this restarts a process; it does not rotate context.

Out of scope: the busy dispatch session (AISDLC-1520) and the job that runs the restart (AISDLC-1522).

## Context

No knowledge entries matched (`cli-context query "hierarchy restart all busy dispatch planner"`). Related: the Draft workflow gap watchdog RFC, repair-scope resolution, DEC-0455, AISDLC-1150, AISDLC-1448.

## Acceptance Criteria
- [x] #1 `restart --all` without the flag never restarts the planner (test).
- [x] #2 `restart --all --include-planner` restarts an idle planner whose handoff is proven, after dispatch and the executors (test).
- [x] #3 A busy planner, a planner with an unproven handoff, and a planner with a pending operator question are each left running, listed in `skipped[]` with the reason, with exit code unchanged (tests).
- [x] #4 A planner that is the calling session is skipped, as dispatch is today (test).
- [x] #5 `docs/operations/cli-hierarchy.md` describes the flag and the skip reasons.
- [x] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

> Note: this summary was written before the pipeline pushed this branch; any statement in it about a refused push or a missing PR is out of date.

Added `cli-hierarchy restart --all --include-planner`. With the flag, `--all` restarts the planner last, under the same rules as a plain `restart <planner>` with no `--force`. A planner that is busy, has no rotation request or an unproven handoff, or has a pending operator question stays running. It is listed in `skipped[]` as `<name>: <reason>`, and the exit code does not change. A planner that is the calling session is skipped by bare name. Without the flag the planner is never restarted.

## Changes

- pipeline-cli/src/hierarchy/restart.ts
- pipeline-cli/src/cli/hierarchy.ts
- pipeline-cli/src/hierarchy/hierarchy.test.ts
- docs/operations/cli-hierarchy.md

## Design decisions

Committed only; I did not rebase, push or open a PR, because the prompt said the pipeline pushes. A new test block in hierarchy.test.ts covers each outcome. The skip reasons are the existing refusal messages from `hierarchyRestart`. A refusal whose message starts with 'refusing to restart' counts as a skip. Any other planner error, such as a start failure, still goes to `failed[]`. The task file `backlog/tasks/AISDLC-1521 - restart all can include an idle planner.md` shows as modified in the worktree. I did not touch it and did not stage it.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (cli-hierarchy send: no delivery path from this CLI to 'uds:/tmp/cc-socks/7550.sock' (live socket uds:/tmp/cc-socks/custom.sock): the harness publishes no soc...)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
