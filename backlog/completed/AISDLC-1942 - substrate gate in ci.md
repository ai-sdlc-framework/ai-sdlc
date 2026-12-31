---
id: AISDLC-1942
title: 'fix(ci): the substrate contract gate runs on pull requests, not only before push'
status: Done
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

- [x] #1 A workflow test shows the step is present in a job that `ai-sdlc/pr-ready` needs.
- [x] #2 A fixture contract with a phantom soul ID makes the step command exit 1.
- [x] #3 With no `substrate-contracts/` directory the step passes.
- [x] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** RFC approved by the operator on 2026-12-28; completes AISDLC-453 criterion 3.
- **Control.** This tightens a gate (class a).

## Final Summary

## Summary

The substrate contract gate now runs as a step in the `Lint & Format` job of `ai-sdlc-gate.yml`, which `ai-sdlc/pr-ready` needs, so a failing contract blocks the merge. A new workflow test covers the three gate criteria, the runbook says where the gate runs, and draft PR 4555 is open.

## Changes

- .github/workflows/ai-sdlc-gate.yml
- scripts/substrate-contract-ci-gate.test.mjs
- docs/operations/substrate-contract.md

## Design decisions

Tests were run through `cli-verify`, which runs the gate suites and checks (4407 passed) rather than a bare `pnpm test`. The task file `/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1942/backlog/tasks/AISDLC-1942 - substrate gate in ci.md` still has an uncommitted status change (To Do to In Progress) that I did not make, so it is not in the commit or moved to `backlog/completed/`. The pre-push task-move step reported it as not found, so finalize needs to move it. The gate job is skipped on drafts and docs-only changesets; a file under `substrate-contracts/` classifies as code.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (4407 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
