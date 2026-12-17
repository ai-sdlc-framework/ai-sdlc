---
id: AISDLC-1662
title: 'feat(desktop-app): show research running, failed and re-run on the Decisions screen as in the 2026-12-14 mockup'
status: To Do
assignee: []
created_date: '2026-12-17'
labels:
  - desktop-app
  - rfc-0066
priority: high
dependencies:
  - AISDLC-1661
references:
  - desktop-app/src/views/DecisionsView.tsx
  - desktop-app/src/views/AnswerForm.tsx
  - control-contract/src/calls.ts
  - control-service/src/handlers.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the approved mockup (`.ai-sdlc/artifacts/_drafts/desktop-mockup-2026-12-14/app.js`, lines about 269-313) shows each decision's research state: a research dot and word in the list row ("researched", "researching", "research failed", "ledger failed"), "Research running. Started N minutes ago by ..." with a spinner, "Research failed. The research agent stopped before writing a ledger: ...", and a "Run research again" button on a failed run and on a failed ledger ("The new agent sees which claims failed."). The shipped screen has none of these. For a decision with no ledger it shows "No evidence ledger is recorded." (`DecisionsView.tsx` about line 125, `AnswerForm.tsx` about line 23) and offers no action, so the operator is stuck (2026-12-17). The requirement stands. 2. Deleted: the dead-end "no ledger" state; it becomes "No research yet" with the request button. 3. Simplified: the app records a request and reads a status; it never starts an agent itself. 4. Accelerated: the operator asks for research from the screen where the decision is. 5. Automated: the planner's orient lists open research requests.

**Change.**

1. Add a control call `decisions.requestResearch {decisionId, note?}` that writes one request record for the decision (location chosen next to the dispatch board, one file per decision; a repeat request replaces it). It refuses a decision that is not open.
2. Extend `decisions.evidence` (or add `decisions.researchStatus`) to return the research state: `none`, `requested` (with time), `running` (with start time and session), `failed` (with the reason), `ledger` (pass or fail, as today).
3. `cli-hierarchy orient --role planner` lists open research requests, so the planner runs the decision-rubric research step and attaches the ledger with AISDLC-1661's command. Status `running` and `failed` come from the planner writing to the same request record.
4. The Decisions screen shows the mockup's states, wording and "Run research again" button. A decision with no ledger and no request shows a "Request research" button. No CLI command text appears in the app UI (operator ruling 2026-12-15).
5. Out of scope: starting research automatically when a decision opens; that design belongs to the planned "decisions arrive researched" RFC (drafted, not yet filed), and this task must not decide it.

## Acceptance Criteria

- [ ] #1 Contract and service test: `decisions.requestResearch` writes the request record, replaces a repeat, and refuses a non-open decision.
- [ ] #2 Service test: the research state is returned for each of none, requested, running, failed and ledger.
- [ ] #3 Orient test: an open request appears in the planner orient output.
- [ ] #4 View tests: each state renders the mockup wording; the re-run and request buttons call `decisions.requestResearch`; options stay disabled until the ledger passes.
- [ ] #5 Screenshot of each state next to the mockup in the PR body.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "desktop decisions screen research"` checked on 2026-12-17; no entries cited.
- **Records.** RFC-0066 (desktop app), DEC-0442 (research step), AISDLC-1661 (attach command), the 2026-12-14 mockup (operator-approved layout and wording reference).
- **Operator, 2026-12-17:** could not answer any decision in the app because no ledger was recorded and there was no button to get one; asked for this task.
