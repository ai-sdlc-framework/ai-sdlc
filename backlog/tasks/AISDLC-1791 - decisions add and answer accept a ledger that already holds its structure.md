---
id: AISDLC-1791
title: 'fix(pipeline-cli): decisions add and answer accept a ledger that already holds its structure'
status: In Progress
assignee: []
created_date: '2026-12-26'
labels:
  - pipeline-cli
  - decisions
  - bug
priority: low
dependencies: []
references:
  - pipeline-cli/src/cli/decisions.ts
  - pipeline-cli/src/cli/decisions-answer.ts
  - pipeline-cli/src/cli/decisions-ledger.ts
  - pipeline-cli/attestation-core/evidence-ledger-core.mjs
---

## Description

**Problem.** `cli-decisions add --evidence <ledger> --draft <draft>` refuses a ledger that has a `structure` block and no stored draft: "its quotes are checked against the draft, and the ledger has none". The draft was given.

`add` in `cli/decisions.ts` first checks the ledger with `requirePassingLedger`, which passes no draft text. `ledgerWithDraft` merges the draft only after that. `checkStructure` in `evidence-ledger-core.mjs` needs the draft. `answerDecision` in `decisions-answer.ts` calls `checkPassingLedger` in the same order. `evidence attach` passes the draft to its first check and works.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the ledger must pass with the draft it covers, and the given draft is that draft. 2. Deleted: the workaround of removing the block and passing `--structure`. 3. Simplified: all three commands check the way `evidence attach` does. 4. Accelerated: nothing. 5. Automated: nothing.

When `--draft` is given, `add` and `answer` pass its text to the first ledger check. The check stays the same: the draft must hash to `draftSha256` and every quote must be found.

## Acceptance Criteria

- [ ] #1 `add` accepts a ledger with an embedded `structure` block when `--draft` is given (test).
- [ ] #2 `answer` does the same (test).
- [ ] #3 Without any draft the refusal stays (test).
- [ ] #4 A draft that does not match the ledger is still refused (test).
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** The planner found it on 2026-12-26 and worked around it by hand. The operator asked on 2026-12-26 that recommended fixes are filed without waiting for a reply.
- **Related.** AISDLC-1744, AISDLC-1664.
- **Control.** The same checks run on the same input. Nothing is loosened.
