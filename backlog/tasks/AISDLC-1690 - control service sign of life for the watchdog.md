---
id: AISDLC-1690
title: "feat(control-service): sign of life the watchdog can read"
status: In Progress
priority: medium
labels:
  - observability
dependencies: []
assumes:
  - RFC-0071
references:
  - control-service/src/server.ts
  - pipeline-cli/src/hierarchy/control-registry.ts
  - pipeline-cli/src/hierarchy/handoff-readers.ts
---

## Description

The watchdog reports the local control service when its state file `control-service.json` is missing or its pid is dead. A process that is alive but frozen looks healthy. DEC-0576 (RFC-0071 OQ-3) decides the fix; this is RFC-0071 phase 1.

## Context

- DEC-0576 and its evidence ledger. Knowledge store: no entry for this topic (`cli-context query`, 2026-12-23).
- AISDLC-1561 keeps the watchdog off any connection to the service. Keep it that way.

**Five-step review (requirements first).** 1. Requirement questioned: a frozen service should raise an alert; no more than that. 2. Delete: no health route and no health request. 3. Simplify: one optional field in a file that already exists. 4. Accelerate: the next watchdog run shows it. 5. Automate: the existing component-liveness row reports it.

**Fix.** Add an optional `lastSeenAt` to `ServiceState`. The service rewrites the state file every 30 seconds with it, and `close()` stops the timer before it removes the file. The watchdog also reports the service when `lastSeenAt` is more than 120 seconds old.

## Acceptance Criteria

- [ ] #1 A running service updates `lastSeenAt` every 30 seconds; the timer does not keep the process alive by itself.
- [ ] #2 After `close()`, the state file is gone and no late write brings it back.
- [ ] #3 The watchdog reports a live pid whose `lastSeenAt` is more than 120 seconds old, with a message that says the service is not responding.
- [ ] #4 A state file without `lastSeenAt` is judged on the pid alone.
- [ ] #5 A test covers the machine waking from sleep: an old `lastSeenAt` that is refreshed on the next timer run does not stay reported.
