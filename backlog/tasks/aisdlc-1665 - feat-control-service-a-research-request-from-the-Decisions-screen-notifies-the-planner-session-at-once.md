---
id: AISDLC-1665
title: 'feat(control-service): a research request from the Decisions screen notifies the planner session at once instead of waiting for its next orient'
status: In Progress
assignee: []
created_date: '2026-12-19'
labels:
  - desktop-app
  - decisions
  - hierarchy
priority: high
dependencies: []
references:
  - pipeline-cli/src/decisions/research-request.ts
  - pipeline-cli/src/hierarchy/planner-notify.ts
  - control-service/src/writes.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: AISDLC-1662 made "Request research" write a request record that the planner sees only in `cli-hierarchy orient`. On 2026-12-19 the operator clicked it on nine decisions and nothing happened until they asked the planner what does the research. The requirement (research starts soon after the click) stands until the drafted "decisions arrive researched" RFC makes research automatic. 2. Deleted: the wait for the next orient. 3. Simplified: reuse the existing planner sender, `createPlannerNotifier` in `pipeline-cli/src/hierarchy/planner-notify.ts` (AISDLC-1190), which already delivers route-to-planner and escalation lines. 4. Accelerated: the planner gets one line within seconds of the click. 5. Automated: the control service sends it; no person relays it.

**Change.**

1. After `decisions.requestResearch` writes a request record (first request or a re-run), the control service sends the running planner one line through `createPlannerNotifier`: `research requested: DEC-NNNN <title>; run the decision-rubric research step and attach the ledger`. Several requests within a short window (for example 30 seconds) go as one line listing the ids.
2. No planner in the roster, or the send fails: the request record stands as today (orient still lists it) and the screen says "Research requested. The planner is not running; it will see this when it starts." The failure is logged, never retried in a loop.
3. The request write never waits on the send and never fails because of it.
4. Out of scope: starting a research agent from the control service (the drafted "decisions arrive researched" RFC).

## Acceptance Criteria

- [ ] #1 Service test: a request sends one planner line naming the decision; three requests inside the window send one line with three ids.
- [ ] #2 Service test: with no planner in the roster or a failing sender, the request record is written, the call succeeds and the response says the planner was not reached.
- [ ] #3 View test: the not-reached wording renders.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "planner notify research request"` checked on 2026-12-19; no entries.
- **Records.** AISDLC-1662 (request record and orient listing), AISDLC-1190 (planner notifier), the drafted "decisions arrive researched" RFC (automatic research; supersedes this once it lands).
- **Operator, 2026-12-19:** "I clicked on the request research buttons, but what actually does the research?"; then "We need a more automated way to do the research"; approved this title and asked to land it asap.
