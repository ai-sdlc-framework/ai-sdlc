---
id: AISDLC-1947
title: 'feat(pipeline-cli): the claim order uses effective priority by default'
status: In Progress
assignee: []
created_date: '2026-12-29'
labels:
  - rfc-0062
  - phase-1
  - dispatch-ranking
priority: medium
dependencies: []
references:
  - spec/rfcs/RFC-0062-algorithm-improvement-directions.md
  - pipeline-cli/src/dispatch/ranking.ts
  - pipeline-cli/src/dispatch/ranking.test.ts
  - pipeline-cli/src/dispatch/board.ts
  - docs/operations/cli-hierarchy.md
assumes:
  - RFC-0062
---

## Description

**Problem.** RFC-0062 Backward Compatibility keeps `ranking: legacy` as the default for one release. That release has passed, the default is still `legacy`, and a repository with no `.ai-sdlc/dispatch.yaml` still orders by enqueue time.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the approved order only helps when it is on. 2. Deleted: the one-release default. 3. Simplified: change one default and keep the key. 4. Accelerated: the order is built and tested. 5. Automated last.

- With no key, `readRankingMode` returns `effective-priority`; `ranking: legacy` still selects the old order.
- Update the runbook.

## Acceptance Criteria

- [ ] #1 With no config file the board orders by the RFC-0062 tuple (test).
- [ ] #2 `ranking: legacy` keeps wave, manifest priority, enqueue time (test).
- [ ] #3 The runbook names the new default and how to go back.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** RFC-0062 Backward Compatibility and OQ-2 (DEC-0386); follows AISDLC-1208.
