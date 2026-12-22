---
id: AISDLC-1681
title: 'fix(hierarchy): time the dispatch tick work outside the named steps and move the slow work out of the tick; limit and period unchanged'
status: To Do
assignee: []
created_date: '2026-12-22'
labels:
  - fix
  - hierarchy
priority: high
dependencies: []
references:
  - pipeline-cli/src/hierarchy/tick-log.ts
  - pipeline-cli/src/hierarchy/dispatch-loop.ts
  - pipeline-cli/src/cli/hierarchy.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the tick must finish inside the 30000 ms the harness waits for `$.process.run`; the work need not all run inside the tick. 2. Delete: any timed-out work that nothing reads. 3. Simplify: use the existing `createTickTimer` (`tick-log.ts`) and detached-run pattern (`launchUsageIngestDetached`); no new log. 4. Accelerate: fewer aborted ticks. 5. Automate: the tick log names every slow part.

**Precondition:** the DEC-0558 answer `measure` is recorded on `main`. If it is not, stop and return `prUrl: null` naming DEC-0558. The 30 s limit and the tick period stay unchanged; no timeout argument is added.

**Facts.** Only `parentUpkeep`, `listPrs`, `listAllPrs`, `markReady`, `landEligible` and `reconcileNow` are timed (`hierarchy.ts` `case 'tick'`, about lines 1969-2090). On the live board, 478 completed ticks from 2026-12-21 had time outside those steps of p50 6.4 s, p99 41 s, max 67.7 s (duration minus the step sum in `tick-log.jsonl`). Candidates, not yet measured: in `runDispatchTick` (`dispatch-loop.ts` line 1215 on) ingest, canary events, budget pacer, scheduler hook, verdicts, ephemeral and stall checks, restarts, flow KPIs, PR alarms, watchdog line, capability liveness, operator digest, held triage and turn budget; in the CLI, the result built after it (`hierarchyStatus`, `settleMessageRequests`, `webhookGate`, `dispatchHandoff`). `StepLog` (line 1206) records start names only, not durations. Process startup is not inside `durationMs`.

## Context

- Knowledge store: `node pipeline-cli/bin/cli-context.mjs query "dispatch tick timeout duration"` returned no results on 2026-12-22.
- DEC-0558 (17,387 completed ticks, 372 aborted lines, 2026-12-13 to 2026-12-20), AISDLC-1577 (tick log), AISDLC-1659.

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Every part of a tick outside today's six timed steps, including the work after `runDispatchTick`, is timed under its own name in `tick-log.jsonl`; an aborted tick names the part that was running (test).
- [ ] #2 The PR body gives per-part p50, p99 and max from live tick-log lines written with the timing on, and names the slow parts. No part is moved without such a measurement; if the session cannot get live lines, it lands the timing alone and the task stays open for the move.
- [ ] #3 Each part measured as the cause of ticks over 30 s no longer blocks the tick (detached or made cheaper); results the dispatch module reads keep their content, at most one tick later (test per moved part).
- [ ] #4 The 30000 ms limit and the tick period are unchanged.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.
<!-- AC:END -->
