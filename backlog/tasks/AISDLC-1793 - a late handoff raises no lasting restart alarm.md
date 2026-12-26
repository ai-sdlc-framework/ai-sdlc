---
id: AISDLC-1793
title: 'fix(pipeline-cli): a late handoff raises no lasting restart alarm'
status: To Do
assignee: []
created_date: '2026-12-26'
labels:
  - pipeline-cli
  - hierarchy
  - bug
priority: medium
dependencies:
  - AISDLC-1770
references:
  - pipeline-cli/src/cli/hierarchy-rotation.ts
  - pipeline-cli/src/hierarchy/handoff-proof.ts
  - pipeline-cli/src/hierarchy/dispatch-loop.ts
  - pipeline-cli/src/hierarchy/dispatch-loop.test.ts
---

## Description

**Problem.** A `session-rotation:` decision can say that a handoff is unproven when it is proven. DEC-0686 and DEC-0691 did. `rotation.log` has "a new RESUME HERE block was written after the request" as the reason of both "handoff unproven" lines. DEC-0691 was withdrawn by hand after the session had been cleared and resumed from that handoff.

`escalateRotation` in `cli/hierarchy-rotation.ts` computes `checkHandoffProof` and uses only its reason text. It files the decision also when the proof holds.

AISDLC-1770 does not cover this. It withdraws a rotation decision when the session has left the roster or its task has a success verdict, and keeps it while the session is alive. A planner session stays alive after it rotates.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the alarm exists to protect unwritten state; with the handoff written nothing is at risk. 2. Deleted: the manual withdrawal. 3. Simplified: the proof that is already computed decides, and the withdraw event that exists closes. 4. Accelerated: the planner stops reading a false alarm. 5. Automated: the tick closes what it opened, last.

- **At the end of the grace.** When the proof holds, no "unproven" decision is filed. One line goes to `rotation.log`.
- **Written but not cleared.** When the session is still over the threshold after one more grace period, one decision is filed that says the handoff is written and the session was not cleared.
- **Already open.** When a session with an open rotation decision is no longer over the threshold, the tick withdraws the decision with that reason.

No session is restarted by this change.

## Acceptance Criteria

- [ ] #1 A grace that ends with a proven handoff files no decision and writes the log line (test).
- [ ] #2 A session that is still over the threshold after the second grace gets one decision that names the real problem (test).
- [ ] #3 An open rotation decision is withdrawn once when its session is under the threshold again (test).
- [ ] #4 An unproven handoff is escalated as today (test).
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** The planner found that AISDLC-1770 leaves these alarms open. The operator asked on 2026-12-26 that recommended fixes are filed without waiting for a reply.
- **Related.** AISDLC-1770 (dependency), AISDLC-1448, AISDLC-1465, DEC-0580, DEC-0686, DEC-0691.
- **Control.** A session with an unproven handoff is still never restarted and is still escalated.
