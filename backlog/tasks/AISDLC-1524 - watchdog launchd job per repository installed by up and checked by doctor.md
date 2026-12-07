---
id: AISDLC-1524
title: "watchdog launchd job per repository, installed by up, removed by down, checked by doctor (gap watchdog RFC, phase 2)"
status: In Progress
priority: high
labels:
  - pipeline-cli
  - hierarchy
  - gap-watchdog
  - phase-2
dependencies:
  - AISDLC-1523
references:
  - pipeline-cli/src/hierarchy/webhook-forwarder.ts
  - pipeline-cli/src/hierarchy/up.ts
  - pipeline-cli/src/hierarchy/down.ts
  - pipeline-cli/src/hierarchy/status.ts
  - pipeline-cli/src/hierarchy/dispatch-loop.ts
  - orchestrator/src/cli/commands/doctor-checks.ts
  - docs/operations/cli-hierarchy.md
---

## Description

The gap watchdog RFC OQ-1 and OQ-6 (operator, 2026-12-06): the gap watchdog of AISDLC-1523 runs as an operating-system job of its own, one per repository, every 30 seconds (the host tick interval). It is not started by the host, the tick or the reconcile scheduler, because each of those is something it watches.

**The job.** A launchd job on macOS, built the way the webhook forwarder's installer is (`webhook-forwarder.ts`): a per-project label, so that two repositories on one machine never collide (AISDLC-1256), a plist that runs `cli-hierarchy watchdog run --board-dir <absolute path>` every 30 seconds, and its own log file. `cli-hierarchy up` installs and loads it; `cli-hierarchy down` unloads and removes it; `restart` leaves it loaded. Installing twice is a no-op, and a changed board directory or CLI path rewrites the plist. On a platform without launchd the command prints the line to schedule and exits 0, as AISDLC-1522 does for the restart job. No machine-level list of boards is added.

**Git environment.** The job is spawned by launchd, never from a git hook. The installer may run from a hook-spawned process, so the plist carries none of `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE` or `GIT_PREFIX` (AISDLC-1129); state this in the PR.

**Each watches the other.** A job that is never installed or is unloaded is silent. The dispatch tick and `cli-hierarchy status` read the watchdog's last run time from `watchdog-report.json` and report a stale watchdog when it is older than three intervals (90 seconds). `doctor` reports a missing or unloaded job when a hierarchy is configured for the repository.

**The check from the resolution.** The assumption is that a run every 30 seconds is cheap enough to leave on; it is falsified by runs over 5 seconds, or a run still going when the next starts. The watchdog takes a run lock: a run that finds the lock held by a live process exits at once and logs the overlap to `watchdog.jsonl`.

Out of scope: systemd or cron installers (filed when an adopter on such a platform asks), any repair or message.

## Context

No knowledge entries matched (`cli-context query "watchdog hand-off gap stall dispatch launchd"`). Source: the workflow gap watchdog RFC, Signed Off by Engineering and Operator on 2026-12-06, PR #3332; the text needed is restated here because the RFC file may not be on `main` when this task starts.

## Acceptance Criteria
- [ ] #1 `up` installs and loads a launchd job with a per-project label that runs the watchdog every 30 seconds with an absolute board directory; a second `up` changes nothing (tests with an injected launchctl).
- [ ] #2 `down` unloads and removes the job; `restart` and `restart --all` leave it loaded (tests).
- [ ] #3 On a platform without launchd the command prints the line to schedule and exits 0 (test).
- [ ] #4 The plist environment carries none of `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`, `GIT_PREFIX` (test), and the PR states the handling.
- [ ] #5 The tick and `status` report a stale watchdog when the last run is older than 90 seconds or the report is missing while the job is expected (tests).
- [ ] #6 `doctor` reports a missing or unloaded job when the repository has a hierarchy configured, and nothing when it has none (tests).
- [ ] #7 A run that finds a live run lock exits without evaluating and logs the overlap; a lock left by a dead process is taken over (tests).
- [ ] #8 `docs/operations/cli-hierarchy.md` documents the job, its label, its log and how to schedule it without launchd.
- [ ] #9 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
