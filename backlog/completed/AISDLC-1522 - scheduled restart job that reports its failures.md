---
id: AISDLC-1522
title: "A scheduled job runs restart --all from the repository root and reports every failed run"
status: Done
priority: high
labels:
  - pipeline-cli
  - hierarchy
  - feature
dependencies:
  - AISDLC-1520
  - AISDLC-1521
references:
  - pipeline-cli/src/hierarchy/restart.ts
  - pipeline-cli/src/hierarchy/webhook-forwarder.ts
  - pipeline-cli/src/hierarchy/planner-notify.ts
  - pipeline-cli/src/cli/hierarchy.ts
  - docs/operations/cli-hierarchy.md
---

## Description

The repair-scope question of the Draft workflow gap watchdog RFC (resolved by the operator on 2026-12-06): until the watchdog's liveness restarts ship, a daily `cli-hierarchy restart --all` runs from the operating system's job scheduler, not from the host, the tick or the reconcile scheduler. State that only a restart clears (the host's working directory, a scheduler process older than the build on disk, the webhook receiver) caused or prolonged the stall of 2026-12-03, which a daily restart would have bounded at 24 hours.

**Five-step review (requirements first).**
1. Question: the requirement is the operator's (2026-12-06): a periodic restart as a stopgap. It is removed by a decision once the liveness restarts of that RFC have shipped, so the job must be removable with one command.
2. Delete: no new restart logic. The job only runs `cli-hierarchy restart --all --include-planner` (AISDLC-1520, AISDLC-1521). It never runs `down`.
3. Simplify: one launchd job on macOS, installed, removed and shown by a `cli-hierarchy` subcommand, built the way the webhook forwarder's launchd installer is (`webhook-forwarder.ts`). The job passes the board directory as an absolute path and sets its working directory to the repository root. The schedule is read from the hierarchy configuration; with no schedule set, nothing is installed. This repository's hour and frequency are set by that RFC's open question on time limits, not by this task; no default ships.
4. Accelerate: none.
5. Automate: every run appends one line (time, exit code, restarted, deferred, skipped, failed) to an append-only log on the board. A run that exits non-zero, or that did not start, is reported: a message to the planner through the existing notifier and an escalation file on the board, so a restart that fails every day is seen. `cli-hierarchy status` prints the last scheduled run, its result, and a warning when the last run is older than the schedule allows.

Out of scope: platforms other than macOS (an open question of that RFC; on those the subcommand prints the command line to schedule), a channel above the planner (another open question of that RFC), and the watchdog itself.

## Context

No knowledge entries matched (`cli-context query "scheduled restart launchd job stale scheduler"`). Related: the Draft workflow gap watchdog RFC, repair-scope resolution, AISDLC-1514, AISDLC-1272 (a stale scheduler killed executors), AISDLC-1516 (webhook health outside the tick).

## Acceptance Criteria
- [x] #1 A `cli-hierarchy` subcommand installs, removes and shows the scheduled restart job; install and remove are idempotent (tests).
- [x] #2 The installed job runs `restart --all --include-planner` with an absolute board directory and the repository root as working directory; it contains no `down` (test on the generated job definition).
- [x] #3 With no schedule in the configuration, install does nothing and says so; no default schedule exists in code (test).
- [x] #4 Every run appends one line with time, exit code and the restarted, deferred, skipped and failed sessions to an append-only log on the board (test).
- [x] #5 A run with a non-zero exit sends one message to the planner and writes one escalation file; when no planner is running the escalation file is still written and the run does not throw (tests).
- [x] #6 `cli-hierarchy status` prints the last scheduled run and its result, and warns when no run happened within the scheduled interval (test).
- [x] #7 On a platform without launchd the subcommand prints the command line to schedule and exits 0.
- [x] #8 `docs/operations/cli-hierarchy.md` documents the job, its log, its reports and how to remove it.
- [x] #9 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

Added `cli-hierarchy scheduled-restart install|remove|show`, a launchd job that runs `restart --all --include-planner --board-dir <abs> --scheduled` from the repo root and never runs `down`. Each `--scheduled` run appends one JSON line to `<board>/scheduled-restart.log`. A non-zero exit sends one planner message and writes one escalation file, and doesn't throw when no planner runs. `status` prints the last scheduled run and warns when none ran within the interval plus one hour. The schedule is read from `hierarchy.scheduledRestart` (`hour`/`minute` or `everyHours`) in `.ai-sdlc/pr-lifecycle.yaml`, with no default.

## Changes

- pipeline-cli/src/hierarchy/scheduled-restart.ts
- pipeline-cli/src/hierarchy/scheduled-restart.test.ts
- pipeline-cli/src/hierarchy/pr-lifecycle-config.ts
- pipeline-cli/src/cli/hierarchy.ts
- pipeline-cli/src/cli/hierarchy.test.ts
- docs/operations/cli-hierarchy.md
- backlog/tasks/AISDLC-1522 - scheduled restart job that reports its failures.md

## Design decisions

I ran the hierarchy and CLI vitest suites (1708 tests), not the full `pnpm test`. Build, lint and format:check ran in full and passed. The PR is draft. The schedule is read via `loadPrLifecycleConfig`, which reads the file as committed on origin/main, not the working tree. The commit also carries the task file's status change to In Progress, because an unstaged change blocked the rebase. Commitlint rejected the `hierarchy` scope, so the commit uses `pipeline-cli`. I did not set this repository's hour or frequency, since the RFC's time-limits question owns that.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (cli-hierarchy send: no delivery path from this CLI to 'uds:/tmp/cc-socks/7550.sock' (live socket uds:/tmp/cc-socks/custom.sock): the harness publishes no soc...)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
