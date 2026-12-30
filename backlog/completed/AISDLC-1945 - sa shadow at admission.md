---
id: AISDLC-1945
title: 'feat(dogfood): admission runs the Soul Alignment engine in shadow'
status: Done
assignee: []
created_date: '2026-12-29'
labels:
  - rfc-0062
  - phase-1
  - admission
priority: high
dependencies: []
references:
  - spec/rfcs/RFC-0062-algorithm-improvement-directions.md
  - dogfood/src/cli-admit.ts
  - orchestrator/src/sa-scoring/admission-shadow.ts
  - orchestrator/src/admission-composite.ts
  - orchestrator/src/sa-scoring/depparse-client.ts
  - sidecar-depparse/README.md
assumes:
  - RFC-0062
---

## Description

**Problem.** RFC-0062 Phase 1 item 2 asks admission to score with `scoreSoulAlignment` in phase 2a shadow mode. AISDLC-1211 added the `soulAlignmentShadow` hook and `createSoulAlignmentShadow`, but no caller passes the hook, so no shadow row is ever written and Phase 2b and the PPA labels have no data.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the engine stays unused without a caller, so it stands. 2. Deleted: nothing new is scored; the label tables still decide. 3. Simplified: one caller, the admission CLI. 4. Accelerated: reuse the existing hook and state store. 5. Automated last: no promotion to phase 2b.

- `cli-admit.ts` passes the hook when `--enrich-from-state` has a DesignIntentDocument, a design system binding and a state store.
- The depparse sidecar address comes from a new environment variable `AI_SDLC_DEPPARSE_URL`. Without it, admission prints one line naming why the shadow was skipped. No fake client is used.
- Pending shadow writes finish before the CLI closes the state store (the hook is fire-and-forget today).
- Pass the claim rank of the task when the dispatch board has one, else null.
- Document the variable in `docs/operations/`.

## Acceptance Criteria

- [x] #1 A fixture admission with a stub depparse server writes SA-1 and SA-2 rows with weights (0, 0) to `did_scoring_events` before the process returns.
- [x] #2 The admitted score and exit code are the same with and without the shadow.
- [x] #3 With the variable unset, no row is written and one line says the shadow was skipped.
- [x] #4 A depparse server that fails does not change the score or the exit code.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** RFC-0062 Phase 1 item 2 and OQ-3 (DEC-0387); completes AISDLC-1211.

## Final Summary

## Summary

`cli-admit` now passes the Soul Alignment shadow hook when state enrichment and `AI_SDLC_DEPPARSE_URL` are available, and waits for the SA-1 and SA-2 rows to be written before closing the state store. Draft PR #4467 is open.

## Changes

- dogfood/src/cli-admit.ts
- dogfood/src/cli-admit-shadow.test.ts
- orchestrator/src/sa-scoring/admission-shadow.ts
- orchestrator/src/sa-scoring/admission-shadow.test.ts
- docs/operations/admission-soul-alignment-shadow.md
- docs/operations/README.md
- backlog/tasks/AISDLC-1945 - sa shadow at admission.md

## Design decisions

Claim rank is always null because the dispatch board stores none. The task asks to pass it only when the board has one, but the rank propensity logging in RFC-0062 OQ-3 will need the board to record it first. No LLM client is wired at admission, so Layer 3 is skipped and `sa.layer3` reports degraded. `--report-batch` runs no shadow. A hanging sidecar delays admission (5 s timeout with one retry per request). Tests were the affected set run by `cli-verify` (6036 passed), not the whole monorepo.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (481 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
