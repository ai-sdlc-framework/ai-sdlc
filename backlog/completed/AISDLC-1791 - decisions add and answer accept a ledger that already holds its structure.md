---
id: AISDLC-1791
title: 'fix(pipeline-cli): decisions add and answer accept a ledger that already holds its structure'
status: Done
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

- [x] #1 `add` accepts a ledger with an embedded `structure` block when `--draft` is given (test).
- [x] #2 `answer` does the same (test).
- [x] #3 Without any draft the refusal stays (test).
- [x] #4 A draft that does not match the ledger is still refused (test).
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** The planner found it on 2026-12-26 and worked around it by hand. The operator asked on 2026-12-26 that recommended fixes are filed without waiting for a reply.
- **Related.** AISDLC-1744, AISDLC-1664.
- **Control.** The same checks run on the same input. Nothing is loosened.

## Final Summary

## Summary

`cli-decisions add` and `answer` now pass the `--draft` text to the first ledger check, so a ledger with an embedded `structure` block and no stored draft is accepted. Draft PR #4238 is open.

## Changes

- pipeline-cli/src/cli/decisions.ts
- pipeline-cli/src/cli/decisions-answer.ts
- pipeline-cli/src/cli/decisions-ledger.ts
- pipeline-cli/src/cli/decisions-evidence.test.ts

## Design decisions

The full `pnpm test` run (exit 0) was made before the rebase and before a one-line type fix in decisions-evidence.test.ts. After the fix, build, lint, format:check and that test file (68 passed) were re-run, and the pre-push hook passed with 100% patch coverage (21/21 lines). In `add`, an unreadable `--draft` file is now reported before a missing or failing ledger. The task file in the worktree has an uncommitted status change (To Do to In Progress) that was there before I started; I left it out of the commit and did not move the file to backlog/completed/.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (3600 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
