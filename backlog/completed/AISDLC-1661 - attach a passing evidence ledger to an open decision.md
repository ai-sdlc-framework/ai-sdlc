---
id: AISDLC-1661
title: 'feat(decisions): attach a passing evidence ledger and its recommendation to an open decision'
status: Done
assignee: []
created_date: '2026-12-17'
labels:
  - decisions
  - rfc-0066
priority: high
dependencies: []
references:
  - pipeline-cli/src/cli/decisions.ts
  - pipeline-cli/src/decisions/evidence-ledger.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the desktop Decisions screen (`desktop-app/src/views/AnswerForm.tsx`, `evidenceBlock`) refuses every option until `.ai-sdlc/decisions/evidence/<DEC>.json` holds a passing ledger (`showDecisionEvidence`, `pipeline-cli/src/cli/decisions.ts`). Today a ledger reaches that path only inside `cli-decisions add` or `answer` (`decisionLedgerRel`, `storeLedgerLocally`, `recordEvents(..., ledgerFiles)`). A decision opened without one, or researched after it opened, can never be answered in the app. On 2026-12-17 all 14 open decisions were in that state, and the planner had to file 13 ledgers by hand (PR #3745). Likewise the screen marks the recommended option ("★ Recommended", listed first, Accept in one click) only from `recommendedOptionId`, which the projection (`pipeline-cli/src/decisions/projection.ts`) takes from the `decision-opened` event alone. Decisions opened by an escalation carry none, and the research step's recommendation lives only in its draft, so on 2026-12-17 no open decision showed a recommendation (operator report). The requirement stands. 2. Deleted: the hand filing. 3. Simplified: one subcommand that reuses the existing ledger check and filing path; no new storage. 4. Accelerated: research done after a decision opens becomes answerable in one command. 5. Automated: the planner runs it after each passing research step.

**Change.**

1. Add `cli-decisions evidence attach <DEC-id> <ledger> [--draft <draft.md>] [--recommend <optionId> --reason <text>] [--file --pr]`.
2. It refuses when the decision does not exist or is not open, or when the ledger fails the same check `evidence check` runs (with `--draft`, the draft-hash check as well). The refusal lists each failing entry.
3. Without `--file` it writes the local copy (`storeLedgerLocally`). With `--file --pr` it files the ledger through the same `recordEvents` ledger-files path `add --file` uses, on its own filing branch and PR. It replaces an existing ledger for that decision and says so.
4. With `--recommend` it also records the research recommendation: the option id must be one of the decision's options (else refused) and `--reason` is required. It is written as one event the projection reads, so `recommendedOptionId` and the recommendation reason the Decisions screen shows come from it when the opening event carried none; a later attach replaces an earlier one. Reuse the existing `recommendation-issued` event type if it fits, else add one. The recommendation is recorded only together with a passing ledger.
5. It records no answer and changes no lifecycle state.

## Acceptance Criteria

- [x] #1 Test: attaching a passing ledger to an open decision writes `.ai-sdlc/decisions/evidence/<DEC>.json`, and `showDecisionEvidence` then returns `status: 'ledger'` with a passing result.
- [x] #2 Test: a failing ledger is refused with each failing entry named, and nothing is written.
- [x] #3 Test: an unknown id and an answered or withdrawn decision are refused.
- [x] #4 Test: `--draft` with a draft whose hash differs from `draftSha256` is refused.
- [x] #5 Test: `--file --pr` hands the ledger to the filing path (seam stubbed), not to the local store.
- [x] #8 Test: `--recommend` with a passing ledger makes the projection return that `recommendedOptionId` and reason; an unknown option id or a missing `--reason` is refused; `--recommend` without a passing ledger is refused.
- [x] #6 `docs/operations/` decision-rubric or decision-authority reference names the command as the step after a passing research run.
- [x] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "decision evidence ledger attach"` checked on 2026-12-17; no entries cited.
- **Records.** DEC-0442 (research step and evidence ledger), AISDLC-1451 (`evidence check`), AISDLC-1500 (recorded-ledger lookup), PR #3745 (the manual filing this replaces).
- **Operator, 2026-12-17 (later):** the interface "still doesn't clearly mark which option is recommended"; approved widening this task and the new title.
- **Operator, 2026-12-17:** "file the three tasks and attach the ledgers first", after the planner reported that the desktop Decisions screen could not take any answer.

## Final Summary

## Summary

The format:check failure came from main and no longer reproduces on the rebased branch. One gap remained: `evidence attach` wrote the local ledger copy verbatim, so it now runs the repository's prettier on that copy, with a new test.

## Changes

- pipeline-cli/src/cli/decisions.ts
- pipeline-cli/src/cli/decisions-evidence.test.ts

## Design decisions

Committed only; not rebased or pushed, so 5b9e8eb33 still needs pushing. `--file --pr` already formatted the ledger through `formatWritten`, covered by an existing test, so only the local-store path changed. As on the filing path, formatting is skipped when the repository has no `node_modules/.bin/prettier`. `add` and `answer --evidence` still store their local copy verbatim; I left them unchanged because this round's check covered `evidence attach` only. The worktree is /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1661.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
