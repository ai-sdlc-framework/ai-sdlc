---
id: AISDLC-1984
title: 'fix(orchestrator): soul drift ignores scoring rows that have no LLM score'
status: To Do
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

- [ ] #1 90 days of phase 2b rows without a Layer 3 result file nothing and report calibrating (test).
- [ ] #2 Hard-gated rows count in a window that also holds a row with a Layer 3 result; three windows with only hard-gated rows file nothing and report calibrating (test).
- [ ] #3 A row stamped early on the first day of the oldest window is read (test against a real SQLite store).
- [ ] #4 The structural mean of SA-2 rows is their coverage (test).
- [ ] #5 A drift decision closed yesterday, created 10 days ago, is not filed again today (test).
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Planner review of DEC-0797 and the minor findings of the reviewers of #4556. DEC-0692: the planner files a class (a) fix at once after a duplicate check; no open task covers this.
- `did_scoring_events` in this repository has no rows today, so nothing is misreported yet.
