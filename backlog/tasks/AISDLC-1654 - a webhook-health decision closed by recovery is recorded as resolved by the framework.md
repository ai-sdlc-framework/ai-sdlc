---
id: AISDLC-1654
title: 'fix(hierarchy): a webhook-health decision closed by recovery is recorded as resolved by the framework, not as an operator answer'
status: To Do
assignee: []
created_date: '2026-12-16'
labels:
  - hierarchy
  - decisions
priority: medium
dependencies: []
references:
  - pipeline-cli/src/hierarchy/webhook-health.ts
  - pipeline-cli/src/hierarchy/webhook-health.test.ts
  - pipeline-cli/src/decisions/event-log.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: when webhook health recovers, `closeEpisode` in `webhook-health.ts` (about lines 274-286) appends a `makeOperatorAnsweredEvent` with `chosenOptionId: 'restart-feed'`, `by: 'operator-dispatch'` and rationale "webhook health recovered at <time>" for every open webhook decision. On 2026-12-16 DEC-0519 was closed this way at 16:01Z, after it had been routed to the operator, although the operator never answered it. The catalog, the operator digest and any count of operator answers therefore show an answer the operator did not give and an option nobody chose. The requirement stands: a decision closed because its condition cleared must say so. 2. Deleted: the synthetic `operator-answered` event. 3. Simplified: use the existing `decision-withdrawn` event type (`makeDecisionWithdrawnEvent`), as other board decisions closed by a cleared condition already do (DEC-0505), with the recovery time as its reason and `by: 'framework'` or the dispatch roster name. 4. Accelerated: none. 5. Automated: none.

**Change.** `closeEpisode` writes `decision-withdrawn` with reason "webhook health recovered at <time>" instead of `operator-answered`. Check the other board writers that close their own decisions on recovery (for example `stuck-pr-decision.ts`, `turn-budget.ts`, the tick-failure and capability decisions) and change any that also write `operator-answered` without an operator, in the same PR; list each one checked in the PR body. Events already written stay as they are (the log is append-only).

## Acceptance Criteria

- [ ] #1 `webhook-health.test.ts`: recovery with an open webhook decision appends one `decision-withdrawn` event naming the recovery time, and no `operator-answered` event.
- [ ] #2 The decision then reads as withdrawn in `cli-decisions show` and is not counted as an operator answer in `operator-digest`.
- [ ] #3 The PR body lists every board writer checked and what changed in each.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "decision log sync"` checked on 2026-12-16; no entries cited.
- **Evidence.** `.ai-sdlc/_decisions/events/2026-12-16T16-01-10.609Z__DEC-0519__operator-answered__713149a2cfa9.json` (`by: operator-dispatch`, rationale "webhook health recovered").
- **Records.** DEC-0519, DEC-0505 (withdrawn when its condition cleared), AISDLC-1343, DEC-0039 (authority comes from the operator's own answer).
- **Operator, 2026-12-16:** approved this title.
