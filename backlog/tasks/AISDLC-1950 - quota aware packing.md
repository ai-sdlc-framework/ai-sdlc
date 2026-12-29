---
id: AISDLC-1950
title: 'feat(pipeline-cli): a claim skips a task that does not fit the current headroom'
status: To Do
assignee: []
created_date: '2026-12-29'
labels:
  - rfc-0062
  - phase-2
  - dispatch-ranking
priority: low
dependencies:
  - AISDLC-1949
references:
  - spec/rfcs/RFC-0062-algorithm-improvement-directions.md
  - pipeline-cli/src/dispatch/board.ts
  - pipeline-cli/src/hierarchy/budget.ts
  - docs/operations/cli-hierarchy.md
assumes:
  - RFC-0062
---

## Description

**Problem.** RFC-0062 OQ-5 asks for single-host first-fit-decreasing packing behind one `fits(task, headroom)` predicate. Claims ignore expected cost, so one large task can take the quota that several small ones would fit.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the constraint is a token budget, not only a slot count. 2. Deleted: multi-host placement (left to RFC-0060). 3. Simplified: one predicate over the ranked list. 4. Accelerated: the pacer already computes the cap and the window pace. 5. Automated last: shadow first.

- Add `fits(task, headroom)` (concurrency slot, worktree, quota headroom in the window), bounded by the executor cap. The rank does not change.
- When quota headroom cannot be computed from the recorded data, the quota term passes.
- Run in shadow behind a key in the board `config.json`: log the task that would be skipped.

## Acceptance Criteria

- [ ] #1 In a fixture, a task larger than the headroom is named in shadow and, with the key on, skipped for a smaller one.
- [ ] #2 With unknown headroom the claim order equals the ranked order.
- [ ] #3 A skipped task stays queued and is claimed when headroom returns.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** RFC-0062 OQ-5 (DEC-0389). Sequenced after the cost estimate.
