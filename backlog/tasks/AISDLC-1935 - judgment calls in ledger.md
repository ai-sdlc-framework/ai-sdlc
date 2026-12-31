---
id: AISDLC-1935
title: 'feat(usage): judgment-layer model calls are recorded in the usage ledger'
status: In Progress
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

- [ ] #1 A test with the fake provider shows one ledger record per provider call, in decide and in shadow mode.
- [ ] #2 A test shows no record for a cache hit or an off-mode evaluation.
- [ ] #3 A test shows that an unwritable usage directory does not change the evaluation result.
- [ ] #4 A test shows that the record holds no string taken from the state or the answers.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Source.** RFC-0050 A2 and A3 (billing pool `pay-per-token`).
- **Related.** AISDLC-650 added the other direct reporters.
