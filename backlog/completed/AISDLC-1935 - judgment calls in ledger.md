---
id: AISDLC-1935
title: 'feat(usage): judgment-layer model calls are recorded in the usage ledger'
status: Done
assignee: []
created_date: '2026-12-29'
labels:
  - reference
  - usage
  - rfc-0050
dependencies: []
assumes: [RFC-0050]
references:
  - spec/rfcs/RFC-0050-usage-ledger-and-model-routing.md
  - reference/src/judgment/evaluate.ts
  - reference/src/usage/reporter.ts
  - reference/src/judgment/evaluate.test.ts
  - docs/operations/usage-ledger.md
priority: medium
dispatchable: true
---

## Description

**Problem.** RFC-0050 A2 says framework code that calls a model itself reports the call through `recordModelCall()` and names the judgment layer. `reference/src/judgment/evaluate.ts` writes tokens to its own log only. API runners, embeddings and reviewer replay report; the judgment provider, which is paid per token, does not. The December ledger on the operator machine has no such row.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: one record per model call is the ledger's purpose. It stands. 2. Deleted: nothing. 3. Simplified: one call to the existing reporter at the one place provider answers arrive. 4 and 5: nothing further.

- After each provider response (decide and shadow modes) call `recordModelCall` with provider, model version, tokens, `billingPool: 'pay-per-token'`, `agentRole: 'judgment:<judgmentId>'` and the task id where the caller knows it.
- A cache hit and an off-mode evaluation record nothing. No state, question or answer text enters the record.

## Acceptance Criteria

- [x] #1 A test with the fake provider shows one ledger record per provider call, in decide and in shadow mode.
- [x] #2 A test shows no record for a cache hit or an off-mode evaluation.
- [x] #3 A test shows that an unwritable usage directory does not change the evaluation result.
- [x] #4 A test shows that the record holds no string taken from the state or the answers.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Source.** RFC-0050 A2 and A3 (billing pool `pay-per-token`).
- **Related.** AISDLC-650 added the other direct reporters.

## Final Summary

## Summary

The judgment layer now records each provider response in the usage ledger through recordModelCall, with billing pool pay-per-token and agent role judgment:<id>. Draft PR #4548 is open.

## Changes

- reference/src/judgment/evaluate.ts
- reference/src/judgment/evaluate.test.ts
- docs/operations/usage-ledger.md
- vitest.hierarchy-env.setup.mjs

## Design decisions

cli-verify passed before the rebase onto origin/main and was not re-run after it; the pre-push patch-coverage gate passed (14/14 changed lines). Outside the task's named files, vitest.hierarchy-env.setup.mjs now sets AI_SDLC_USAGE_DIR to a temporary directory, so that tests with the fake provider do not write to the operator's real ledger. I also ran the usage-related pipeline-cli (3316) and orchestrator (471) tests against it. No record is written for a provider call that throws or times out, because there are no token counts; a billed response with mismatched answers is recorded. The commit and PR use the scope 'reference' because commitlint rejects the task title's 'usage' scope. The backlog task file at /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1935/backlog/tasks/AISDLC-1935 - judgment calls in ledger.md has an uncommitted status change (To Do to In Progress) that I did not make and left unstaged for finalize.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (4721 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
