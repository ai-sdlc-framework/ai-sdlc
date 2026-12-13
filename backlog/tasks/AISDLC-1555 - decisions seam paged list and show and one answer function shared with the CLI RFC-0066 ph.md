---
id: AISDLC-1555
title: 'decisions seam: paged list and show, and one answer function shared with the CLI (RFC-0066 phase 1)'
status: To Do
assignee: []
created_date: '2026-12-13'
labels:
  - rfc-0066
  - phase-1
  - pipeline-cli
  - decisions
dependencies: []
references:
  - spec/rfcs/RFC-0066-local-control-service-and-desktop-app.md
  - pipeline-cli/src/cli/decisions.ts
  - pipeline-cli/src/decisions/projection.ts
  - pipeline-cli/src/decisions/event-log.ts
  - pipeline-cli/src/decisions/escalation-chain.ts
  - pipeline-cli/package.json
priority: high
---

## Description

RFC-0066 lets the app answer a decision "through the same validation as `cli-decisions answer`" (section "1. Library seams"; OQ-5, DEC-0482). Today that validation is inline in the yargs handler of `pipeline-cli/src/cli/decisions.ts`: `requireAnswerAttribution`, `answerRefusal` (`decisions/escalation-chain.ts`), `requirePassingLedger` / `requireRecordedLedger`, `makeOperatorAnsweredEvent`, `appendDecisionEvent`. There is no exported answer function, so a second caller would have to copy the checks.

**Scope.**

- Extract one function, exported from `./decisions`, that performs the whole answer: attribution, the refusal rules, the evidence-ledger requirement, the rationale requirement, and the event append. It returns a typed result (answered, or refused with the reason) and never exits the process or prints.
- `cli-decisions answer` becomes a caller of that function. Its flags, output and exit codes do not change.
- Export a paged list (open first, as `rankDecisions` orders them today) and a show call from `./decisions`, built on `listDecisions` and `projectDecision` (`decisions/projection.ts`). Both take the project root explicitly. The show call includes the options, the recommended option and the path of the evidence ledger when one is recorded.

Out of scope: the service route that calls the answer function (AISDLC-1565).

## Acceptance Criteria

- [ ] #1 `cli-decisions answer` contains no check of its own: a test asserts that the handler delegates to the exported function (for example by answering through both paths on equal fixtures and comparing the appended events byte for byte, apart from timestamps).
- [ ] #2 The exported answer function refuses, with the same reason text as the CLI today, an answer without a rationale, without attribution, without a passing evidence ledger where the CLI requires one, and on a record `answerRefusal` refuses (one test per refusal).
- [ ] #3 The existing tests of `cli-decisions answer` pass unchanged.
- [ ] #4 The paged list returns open decisions first, has a page limit enforced in code, and a test for cursor and total.
- [ ] #5 The show call returns options, recommended option and ledger path for a fixture decision; it returns a typed not-found for an unknown id.
- [ ] #6 All three calls take the project root as an argument (test with an unrelated working directory).

## Context

- **Knowledge store.** `cli-context query` for "desktop app control service", "library seams hierarchy status", "tauri websocket terminal" and "dashboard terminal UI removal" returned no entries on 2026-12-13.
- **Source.** RFC-0066 (Signed Off, Engineering + Operator, 2026-12-13; #3467), section "1. Library seams", OQ-5.
- **Decisions.** DEC-0482 (closed write set; the CLI's evidence check is kept), confirmed by the operator in DEC-0493. RFC-0035: a decision is answered only through the Decision Catalog's checks.
- **Plan.** One of the RFC-0066 implementation tasks AISDLC-1554 to AISDLC-1574, filed together on the operator's instruction of 2026-12-13 (sign off, then file).
