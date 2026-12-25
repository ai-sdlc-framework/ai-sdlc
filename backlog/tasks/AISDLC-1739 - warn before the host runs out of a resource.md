---
id: AISDLC-1739
title: 'feat(pipeline-cli): warn when resources near a limit or background jobs stop'
status: In Progress
assignee: []
created_date: '2026-12-25'
labels:
  - pipeline-cli
  - control-service
  - watchdog
  - observability
priority: medium
dependencies:
  - AISDLC-1733
  - AISDLC-1735
references:
  - control-service/src/server.ts
  - pipeline-cli/src/hierarchy/handoff-table.ts
  - pipeline-cli/src/hierarchy/handoff-readers.ts
  - pipeline-cli/src/hierarchy/watchdog.ts
  - docs/operations/cli-hierarchy.md
---

## Description
**Five-step review (requirements first).** 1. Requirement questioned: on 2026-12-24 the only sign was one repeated line, `is the job loaded?`, for two hours; it named neither the cause nor that every new process was failing. 2. Deleted: no new alert channel. 3. Simplified: the sampler raises the warning, because it keeps running when launchd jobs do not. 4. Accelerated: minutes, not hours. 5. Automated: no one has to watch the screen.

**Change.** The control service checks each sample and writes a warning, shown in the desktop app and as one watchdog gap, when:

1. free disk is under 10%, or swap is in use and available memory is under the 4 GiB floor, for 5 minutes;
2. load is over twice the core count for 15 minutes;
3. the estimated process launches since the last restart pass 1.5 billion: the text recommends a restart and says that the limit is suspected, not proven;
4. a launchd job of ai-sdlc has not completed for 5 minutes, or its last exit code is 78: the text gives the exit code and says that new processes may be failing on the whole host.

Each warning says what is wrong, for how long, the value, the limit and the next step. It is raised once and closed when the condition ends. The thresholds appear in `resources.limits` when AISDLC-1736 has landed. A warning never stops a session, holds the drain or restarts the host.

## Acceptance Criteria

- [ ] #1 A test for each of the four conditions raises exactly one warning, and closes it when the condition ends.
- [ ] #2 A short peak raises nothing.
- [ ] #3 With every launchd job failing with exit code 78, the warning still appears, because the running service raises it.
- [ ] #4 The planner receives one report for a warning, not one for each sample.
- [ ] #5 The operations page lists the warnings and thresholds.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.

## Context

- **Origin.** The planner proposed a warning after the crash diagnosis; the operator then asked for the monitoring in AISDLC-1735 to 1737. The operator approved filing it on 2026-12-25 ("yes file them all").
- **Incident, 2026-12-24.** The host panicked at 19:52 after 33 days up. From 18:02:06 every newly started process was refused the directory service, so launchd jobs (the watchdog included) failed for two hours while running processes went on. The suspected cause, not proven, is the 32-bit process version counter passing 2^31. With no executor running, the host still started about 260 processes per second. Nothing recorded load, memory or launch rate, so the cause could only be inferred.
- **Knowledge store.** `cli-context query "resource limits load headroom desktop app monitoring"` returned no entries on 2026-12-25.
- **Records.** RFC-0064 (gap watchdog), AISDLC-1735 (samples), AISDLC-1690 (control service sign of life).
