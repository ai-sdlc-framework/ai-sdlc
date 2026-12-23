---
id: AISDLC-1682
title: 'fix(hierarchy): while a notice to a session is undelivered, fold later notices into one pending message instead of filling the harness peer queue'
status: In Progress
assignee: []
created_date: '2026-12-22'
labels:
  - fix
  - hierarchy
priority: medium
dependencies: [AISDLC-1678]
references:
  - ai-sdlc-plugin/hooks/hierarchy/dispatch.ts
  - pipeline-cli/src/hierarchy/delivery.ts
  - pipeline-cli/src/hierarchy/message-request.ts
  - pipeline-cli/src/hierarchy/watchdog-notify.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the recipient must learn each distinct fact once; it does not need one message per tick. 2. Delete: repeats of the same state. 3. Simplify: hold notices on the board while one is unreceipted, then send one message; no queue service and no new timer beyond the tick. 4. Accelerate: a recipient that comes back reads one message. 5. Automate: tests of the fold.

**Precondition:** the DEC-0523 answer `coalesce` is recorded on `main`. If it is not, stop and return `prUrl: null` naming DEC-0523.

**Facts.** On 2026-12-17 the harness dropped 5 peer messages because a recipient's queue was full (DEC-0523; that the recipient was the planner is not confirmed). A message the harness accepted cannot be edited, so folding must happen before `send`. In `dispatch.ts`, `tellPlanner` (line 561) and `deliverMessageRequests` (line 443) send each item at once; `recordSend` keeps only the last send, and `delivery.ts` compares it with the recipient's `receipt-<name>.json`. Watchdog notices carry a `{id}` whose receipt is read per id (`watchdog-notify.ts` `hasReceipt`), so folding must still confirm each folded id. Unverified: whether the socket sender in `planner-notify.ts` (used by the tick CLI) fills the same queue.

Commands (`enqueue`, `rotate`, `reenter`) are not notices and are not folded.

## Context

- Knowledge store: `node pipeline-cli/bin/cli-context.mjs query "peer message queue coalesce notices"` returned no results on 2026-12-22.
- DEC-0523, AISDLC-1446 (message requests), AISDLC-1464 (receipts), AISDLC-1655 (repeat escalations folded). AISDLC-1678 changes `tellPlanner` and runs first.

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 While the last notice to a recipient has no receipt, further notices are kept on the board (they survive a module reload) and none is sent to that recipient; other recipients are unaffected (test).
- [ ] #2 On receipt, the kept notices go out as one one-line message. Every distinct routed PR, escalation, digest veto and dispatch failure is in it; only identical lines, and older values of the same state (same watchdog row and item, blockers), are replaced by the newest (test).
- [ ] #3 With no receipt for 60 minutes, or when the recipient session is replaced, the pending message is sent again, so a dropped message cannot hold notices forever; a refused send keeps them for the next tick (test).
- [ ] #4 Watchdog and digest receipts still settle for each folded id (test).
- [ ] #5 A recipient that receipts every message gets each notice at once, as today (test).
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
<!-- AC:END -->
