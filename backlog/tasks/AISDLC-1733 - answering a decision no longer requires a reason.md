---
id: AISDLC-1733
title: 'fix(desktop-app): answering a decision no longer requires a reason'
status: To Do
assignee: []
created_date: '2026-12-24'
labels:
  - desktop-app
  - decisions
priority: high
dependencies: []
references:
  - desktop-app/src/views/AnswerForm.tsx
  - desktop-app/src/views/write-views.test.tsx
  - docs/operations/cli-hierarchy.md
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the rule that an answer needs a reason (AISDLC-1405) guards against agents answering with no author and no reason. The operator ruled on 2026-12-24 that it should not apply to them in the app. 2. Deleted: the required text box. 3. Simplified: every option is one click. 4. Accelerated: the operator answers faster. 5. Automated: the record says when no reason was given.

**Problem.** In the Decisions screen, choosing an option that is not recommended, or any option when the record has no recommendation or no reason for it, opens a text box, and the answer button stays disabled until it holds text. The operator is already recorded by name, and the choice itself is the ruling.

**Change.** Each option button sends the answer in one click. An optional field labelled `Add a note (optional)` is available before answering, and its text is sent as the rationale. With an empty note the app sends `No reason given.`; Accept keeps `Accepted the recommendation: <reason>` when the record has a reason. The attribution check in `pipeline-cli` does not change, so agents and the command line must still give a reason. The free-text answer card and the reason for a hold do not change.

## Acceptance Criteria

- [ ] #1 Any option is answered in one click with no text.
- [ ] #2 A note that was typed is recorded as the rationale.
- [ ] #3 An answer without a note records `No reason given.` and the name of the operator.
- [ ] #4 The command line still refuses an answer without a rationale.
- [ ] #5 An answer is still blocked while the evidence ledger has not passed.
- [ ] #6 The operations page describes the new behaviour.
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Records.** AISDLC-1405 (the rule), AISDLC-1565 and AISDLC-1663 (the form), DEC-0091 (the case behind the rule).
