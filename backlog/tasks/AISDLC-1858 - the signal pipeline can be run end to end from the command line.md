---
id: AISDLC-1858
title: 'feat(orchestrator): the signal pipeline can be run end to end from the command line'
status: In Progress
assignee: []
created_date: '2026-12-28'
labels:
  - rfc-0030
  - signal-ingestion
  - orchestrator
  - cli
priority: medium
dependencies: []
references:
  - spec/rfcs/RFC-0030-signal-ingestion-pipeline.md
  - orchestrator/src/signal-ingestion/index.ts
  - orchestrator/src/signal-ingestion/config.ts
  - orchestrator/src/signal-ingestion/significance.ts
  - orchestrator/src/signal-ingestion/d1.ts
  - orchestrator/src/signal-ingestion/adapters/manual.ts
  - orchestrator/src/signal-ingestion/residency.ts
  - orchestrator/src/sa-scoring/did-compiler.ts
  - orchestrator/src/compliance/loader.ts
  - orchestrator/src/cli/index.ts
  - docs/operations/signal-ingestion.md
assumes:
  - RFC-0030
---

## Description

**Problem.** Every stage of RFC-0030 exists as a library function and nothing calls them in order. There is no way to enter a signal, run the pipeline or see a cluster. Manual entries and quarantine are held in memory only, and no code sets `cluster.saResonance`, so every cluster would stay `pending`. The runbook names `cli-signals add` as future work.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: one working end-to-end path is what OQ-13.1 asks of v1. It stands. 2. Deleted: a daemon, a database and a TUI. 3. Simplified: two commands over local files, manual adapter first. 4. Accelerated: the manual path needs no credential. 5. Automated last: no schedule.

- `ai-sdlc signals add` (new command file): records `attestedBy`, optional `evidenceUrl`, `attestedAt` from the git committer, and enforces the daily cap across runs.
- `ai-sdlc signals run`: fetch, residency check, classify, cluster, flooding and quarantine, SA resonance, significance, D1, manual-share metric. Print the clusters and write a report.
- SA resonance comes from the existing deterministic SA layers against the soul's compiled DID. No LLM call.
- Persist signals, quarantine entries and reports under a git-ignored directory in `.ai-sdlc/state/`; signal text is never committed. Add `ai-sdlc signals unquarantine <decision>`.
- Forward each pipeline decision to the Decision Catalog.
- With `enabled: false` (the default) `run` does nothing and says so.

**Not in this task.** Live source adapters (AISDLC-1859), feeding D1 into admission, and reputation weighting.

## Acceptance Criteria

- [ ] #1 `add` then `run` in a fixture project gives one cluster with a D1 score.
- [ ] #2 The eleventh manual entry by one operator in a UTC day, across separate processes, is refused with `manual-signal-rate-limit-exceeded`.
- [ ] #3 A quarantined signal stays out of D1 in a later process and returns after `unquarantine`.
- [ ] #4 An out-of-scope cluster is excluded from D1 and listed; no cluster is left `pending` when a DID is present.
- [ ] #5 With the pipeline disabled, nothing is written.
- [ ] #6 The persistence directory is ignored by git (test).
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** RFC approved by the operator on 2026-12-28; follow-up to AISDLC-343..348 and 430..433, which built the stages.
- **Pending review.** Design Authority sign-off is listed as pending in the RFC.
