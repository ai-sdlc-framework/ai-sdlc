---
id: AISDLC-1527
title: "watchdog restarts a component whose liveness row is bad (gap watchdog RFC, phase 4)"
status: In Progress
priority: medium
labels:
  - pipeline-cli
  - hierarchy
  - gap-watchdog
  - phase-4
dependencies:
  - AISDLC-1526
references:
  - pipeline-cli/src/hierarchy/restart.ts
  - pipeline-cli/src/hierarchy/host-liveness.ts
  - pipeline-cli/src/hierarchy/judgment-liveness.ts
  - pipeline-cli/src/hierarchy/reconcile-scheduler.ts
  - pipeline-cli/src/hierarchy/webhook.ts
  - docs/operations/cli-hierarchy.md
---

## Description

The gap watchdog RFC OQ-2 (operator, 2026-12-06): besides the four catalogue repairs of AISDLC-1526, the watchdog may restart a component whose liveness row is bad: stale, dead, on an old build, or failing. These restarts act on evidence. The daily `cli-hierarchy restart --all` (AISDLC-1520 to AISDLC-1522) is the stopgap until they have shipped; a planner or operator decision removes the daily job afterwards, and this task does not remove it.

**Components and their evidence.** The dispatch host (tick time older than its limit, or a working directory that is not the project root, the cause of the 2026-12-03 stall), the reconcile scheduler (dead pid, or a build older than the checkout's, as pid 46721 was from 2026-11-30), the webhook receiver (no deliveries while the forwarder is healthy). `judgment` DOWN is not a process and is reported, not restarted.

**Rules.** A restart goes through the existing `restart` code path for that one component, never `down`, so DEC-0455 and the operator direction of 2026-10-28 (a full teardown is an operator action) are untouched. It keeps inflight claims, never passes `force`, and never restarts a busy session: a busy session is reported and left. One restart per component per 30 minutes; a component that is still bad after two restarts becomes an escalation. These restarts keep running while the board is held (OQ-2, the two catalogues). Every restart is appended to `watchdog.jsonl` and reported after the fact.

Out of scope: restarting executors or the planner on evidence, removing the daily restart job.

## Context

No knowledge entries matched (`cli-context query "watchdog hand-off gap stall dispatch launchd"`). Source: the workflow gap watchdog RFC, Signed Off by Engineering and Operator on 2026-12-06, PR #3332; the text needed is restated here because the RFC file may not be on `main` when this task starts.

## Acceptance Criteria
- [ ] #1 A stale host tick, a host working directory that is not the project root, a dead scheduler pid, a scheduler build older than the checkout and a silent webhook receiver each trigger a restart of that one component (tests).
- [ ] #2 A busy session is never restarted; the gap is reported (test).
- [ ] #3 No restart passes `force` or calls the `down` path, and inflight claims are kept (tests).
- [ ] #4 A component is restarted at most once per 30 minutes; still bad after two restarts, it becomes an escalation (tests with an injected clock).
- [ ] #5 The restarts run while the board is held (test).
- [ ] #6 `judgment` DOWN produces a report and no restart (test).
- [ ] #7 Every restart is recorded in `watchdog.jsonl` (test); `docs/operations/cli-hierarchy.md` documents the evidence and the limits.
- [ ] #8 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
