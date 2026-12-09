---
id: AISDLC-1526
title: "watchdog repair catalogue: fallback tick, requeue, forwarder rebuild, control-line retry (gap watchdog RFC, phase 4)"
status: In Progress
priority: medium
labels:
  - pipeline-cli
  - hierarchy
  - gap-watchdog
  - phase-4
dependencies:
  - AISDLC-1523
  - AISDLC-1524
references:
  - pipeline-cli/src/hierarchy/host-liveness.ts
  - pipeline-cli/src/hierarchy/hold.ts
  - pipeline-cli/src/hierarchy/dispatch-loop.ts
  - pipeline-cli/src/hierarchy/webhook-forwarder.ts
  - pipeline-cli/src/hierarchy/webhook-repair.ts
  - pipeline-cli/src/cli/hierarchy.ts
  - docs/operations/cli-hierarchy.md
---

## Description

The gap watchdog RFC OQ-2 (operator, 2026-12-06): the watchdog may repair without a person from a closed catalogue of four actions. An entry must be idempotent, stop no running work and discard no unrecorded state. Adding an entry needs a decision record; the catalogue module says so in its header and a test pins the list.

**The four repairs.**
1. **Fallback tick.** Any pending hand-off row triggers a tick. This replaces the queue-only condition in `host-liveness.ts`, where the scheduler's fallback tick fires only when the queue is non-empty; a brief enters the queue only inside a tick, so a brief with an empty queue was never picked up (failure b of the RFC).
2. **Requeue a claim whose executor is gone.**
3. **Rebuild the webhook forwarder** when its row is bad, through the existing rebuild path.
4. **Retry a control line** (`reenter`) that was refused by the reconcile lock and has no result reply.

**The hold rule (OQ-2, the two catalogues).** The requeue repair does not run while the board is held, whoever set the hold: `cli-hierarchy hold`, the canary or the budget pacer (`hold.ts`). The other three repairs still run under a hold, and the watchdog still detects and reports. The fallback tick needs no check of its own, because a held tick already skips claims, relaunches, re-queues, stall reaping and session restarts and keeps ingesting and reporting. A requeue skipped for a hold is recorded in the report with the hold's reason.

**Record.** Every repair attempt is appended to `watchdog.jsonl` with its row, item, action and result, and is reported to the planner after the fact through the delivery of AISDLC-1525 when that has landed (the report file carries it either way). A repair that fails is retried on the next run at most three times, then the item becomes a report.

Out of scope: restarting a session or component (AISDLC-1527), the mitigations of the Draft flow-KPI RFC (PR #3299), which stay a separate list with their own owner.

## Context

No knowledge entries matched (`cli-context query "watchdog hand-off gap stall dispatch launchd"`). Source: the workflow gap watchdog RFC, Signed Off by Engineering and Operator on 2026-12-06, PR #3332; the text needed is restated here because the RFC file may not be on `main` when this task starts.

## Acceptance Criteria
- [ ] #1 The catalogue module exports exactly four repair ids, and a test fails when one is added or removed without updating the pinned list.
- [ ] #2 A brief whose tasks are not on the board triggers a fallback tick with an empty queue (test); the queue-only condition in `host-liveness.ts` is replaced.
- [ ] #3 A claim whose executor is gone is requeued once, and a second run does not requeue it again (test).
- [ ] #4 With the board held (by `cli-hierarchy hold`, the canary or the budget pacer) the requeue does not run and the report records the skip with the hold's reason; the other three repairs still run (tests).
- [ ] #5 A forwarder row that is bad triggers the existing rebuild; a control line refused by the reconcile lock is sent again once the lock is free (tests).
- [ ] #6 Each attempt is appended to `watchdog.jsonl`; a repair failing three runs in a row turns its item into a report (tests).
- [ ] #7 No repair stops a running session or removes a file that is not its own marker (test over the four repairs).
- [ ] #8 `docs/operations/cli-hierarchy.md` lists the catalogue, the hold rule and the rule for adding an entry.
- [ ] #9 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
