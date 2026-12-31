---
id: AISDLC-1942
title: 'fix(ci): the substrate contract gate runs on pull requests, not only before push'
status: In Progress
assignee: []
created_date: '2026-12-29'
labels:
  - rfc-0028
  - ci
  - substrate
priority: medium
dependencies: []
references:
  - spec/rfcs/RFC-0028-engineering-axis-substrate-enforcement.md
  - scripts/check-substrate-contract.mjs
  - .github/workflows/ai-sdlc-gate.yml
  - .husky/pre-push
  - docs/operations/substrate-contract.md
assumes:
  - RFC-0028
---

## Description

**Problem.** RFC-0028 OQ-7.2 rule 1 says structural drift blocks the merge. `check-substrate-contract.mjs` runs only from the pre-push hook. CI runs the script's unit tests, not the script against the repository, so a skipped or absent hook lets a failing contract merge. AISDLC-453 recorded its CI criterion as partial.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a hard gate that only a local hook runs is not hard. It stands. 2. Deleted: the separate `substrate-contract-integrity.yml` workflow that AISDLC-453 named; one CI run per PR (AISDLC-727). 3. Simplified: one step in the existing gate job. 4. Accelerated: the script takes seconds and needs no build. 5. Automated last.

- Add `node scripts/check-substrate-contract.mjs` to `ai-sdlc-gate.yml` in a job that feeds `ai-sdlc/pr-ready`, with decision emission off in CI (`AI_SDLC_SKIP_DECISION_EMIT=1`).
- Say in the runbook where the gate runs.

## Acceptance Criteria

- [ ] #1 A workflow test shows the step is present in a job that `ai-sdlc/pr-ready` needs.
- [ ] #2 A fixture contract with a phantom soul ID makes the step command exit 1.
- [ ] #3 With no `substrate-contracts/` directory the step passes.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** RFC approved by the operator on 2026-12-28; completes AISDLC-453 criterion 3.
- **Control.** This tightens a gate (class a).
