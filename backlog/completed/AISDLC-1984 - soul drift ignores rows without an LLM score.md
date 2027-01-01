---
id: AISDLC-1984
title: 'fix(orchestrator): soul drift ignores scoring rows that have no LLM score'
status: Done
assignee: []
created_date: '2026-12-31'
labels:
  - rfc-0028
  - substrate
  - drift
priority: medium
dependencies:
  - AISDLC-1944
references:
  - orchestrator/src/sa-scoring/drift-monitor.ts
  - orchestrator/src/sa-scoring/drift-monitor.test.ts
  - orchestrator/src/sa-scoring/composite.ts
  - docs/operations/substrate-contract.md
assumes:
  - RFC-0028
dispatchable: true
---

## Description

**Problem.** AISDLC-1944 (PR #4556) skips phase 2a rows in soul drift, because their zero weights fix the composite. The next phase has the same fault as long as admission has no Layer 3 (LLM) client: the LLM share of the score is then missing. A run of `computeSoulAlignment` with perfect inputs and no Layer 3 gives SA-1 = 0.2 in phase 2b and 0.35 in phase 2c. Drift fires under 0.4, so every soul would be reported as drifting after three windows.

Skipping those rows is not enough. Hard-gated rows have no Layer 3 result either, and their SA-1 is a real 0. Without an LLM client they would be the only samples left, so one out-of-scope item in each window would report drift.

Three smaller faults in the same code:

- `detectSoulDrift` passes an ISO time as `since`, and the store compares it as text with SQLite stamps (`2026-10-02 08:00:00`). A space sorts before `T`, so the rows of the first day are dropped.
- `computeWindowStats` reads `score` from the Layer 2 result. An SA-2 row stores `overallCoverage` there, so its structural mean is always 0 and the drift note can blame the wrong layer.
- The 7-day pause after a drift decision counts from its creation, not from its answer. A decision answered after 7 days is filed again at once.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a drift report must mean that the scores moved, so a row whose score is capped by a missing layer is not a sample. 2. Deleted: nothing. 3. Simplified: one rule in `isDriftSample`, for every phase. 4. Accelerated: nothing. 5. Automated last: no new automation.

- `isDriftSample` also skips a row with no Layer 3 result, unless Layer 1 hard-gated it (Layer 3 is skipped there on purpose, and 0 is the real score).
- A window counts as breaching only when it holds at least one row with a Layer 3 result. A soul with no such row at all is calibrating.
- Compare `since` in the format the store writes.
- Read `overallCoverage` for SA-2 rows.
- Count the 7-day pause from the time the decision was closed.
- Say in the runbook that drift stays calibrating until rows with an LLM score exist.

## Acceptance Criteria

- [x] #1 90 days of phase 2b rows without a Layer 3 result file nothing and report calibrating (test).
- [x] #2 Hard-gated rows count in a window that also holds a row with a Layer 3 result; three windows with only hard-gated rows file nothing and report calibrating (test).
- [x] #3 A row stamped early on the first day of the oldest window is read (test against a real SQLite store).
- [x] #4 The structural mean of SA-2 rows is their coverage (test).
- [x] #5 A drift decision closed yesterday, created 10 days ago, is not filed again today (test).
- [x] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Planner review of DEC-0797 and the minor findings of the reviewers of #4556. DEC-0692: the planner files a class (a) fix at once after a duplicate check; no open task covers this.
- `did_scoring_events` in this repository has no rows today, so nothing is misreported yet.

## Final Summary

## Summary

Soul drift now reads only scoring rows with a Layer 3 result, plus hard-gated SA-1 rows in a 30-day window that holds one. It also reads first-day SQLite stamps, takes the SA-2 structural mean from coverage, and counts the 7-day pause from the decision's answer. Draft PR #4627 is open.

## Changes

- orchestrator/src/sa-scoring/drift-monitor.ts
- orchestrator/src/sa-scoring/drift-monitor.test.ts
- orchestrator/src/sa-scoring/soul-drift.ts
- orchestrator/src/sa-scoring/soul-drift.test.ts
- dogfood/src/soul-drift.ts
- dogfood/src/soul-drift.test.ts
- docs/operations/substrate-contract.md

## Design decisions

Tests ran through cli-verify, which covers the affected packages (dogfood and orchestrator) and not the whole suite. The pre-push patch coverage gate passed with 50 of 50 lines covered.

SA-2 hard-gated rows without a Layer 3 result are not read, because the hard gate fixes only SA-1. For a decision closed without an answer, the 7-day pause counts from its last update.

The task file in /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1984/backlog/tasks/ has an uncommitted status change (To Do to In Progress) that was already there when verification ran. I left it out of the commit, and the task has not been moved to backlog/completed/. The pre-push hook also reported that it did not find AISDLC-1984 in backlog/tasks/ and skipped the task move.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (154 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
