---
id: AISDLC-1890
title: 'fix(dispatch): a brief whose prerequisites are on the board can be enqueued by hand'
status: Done
assignee: []
created_date: '2026-12-28'
labels:
  - pipeline-cli
  - dispatch
priority: low
dependencies: []
references:
  - pipeline-cli/src/cli/dispatch.ts
  - pipeline-cli/src/hierarchy/dispatch-loop.ts
  - pipeline-cli/src/hierarchy/brief.ts
---

## Description

**Problem.** Two paths put a brief on the board and they disagree. The dispatch tick accepts a prerequisite that is queued. `cli-dispatch enqueue --from-brief` accepts only one that is done or in the same brief, and refuses the rest. The brief itself says that the board will not hold such tasks back, which is not true: the `after` list holds them.

**Evidence.** On 2026-12-29 the brief `tasks-aisdlc-1862-plus-1.md` named AISDLC-1860, 1884 and 1886 as prerequisites, all three queued. The command answered `after id neither in the brief nor done`. The tick ingested the same brief and holds both tasks on those prerequisites.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the refusal exists so that a mistyped id cannot hold a task for ever; that still holds. 2. Deleted: the wrong sentence in the brief. 3. Simplified: one rule for both paths. 4. Accelerated: nothing. 5. Automated last: nothing.

- `enqueue --from-brief` also accepts an `after` id that is queued or inflight on the board. An id that is unknown, or only failed or blocked, is still refused.
- The brief says that a prerequisite with an `after` entry is held by the board, and keeps the warning only for a prerequisite that has none.

## Acceptance Criteria

- [x] #1 A brief whose `after` id is queued, and one whose id is inflight, are enqueued and stay held (test).
- [x] #2 A brief whose `after` id is unknown is refused, and nothing is written (test).
- [x] #3 The generated brief does not say the board ignores a prerequisite that is in the `after` list (test).
- [x] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- Reported by the dispatch session on 2026-12-29.
- Knowledge store: no entry found for this subject.

## Final Summary

## Summary

Addressed the review finding: `enqueue --from-brief` now accepts an `after` id only if it is in the brief, queued, inflight, delivered or done, and refuses one that is only failed or blocked. Added tests for both refusals (nothing written) and for the delivered case, and updated the related wording.

## Changes

- docs/operations/cli-hierarchy.md
- pipeline-cli/src/cli/dispatch.test.ts
- pipeline-cli/src/cli/dispatch.ts
- pipeline-cli/src/dispatch/board.ts
- pipeline-cli/src/hierarchy/brief.ts
- pipeline-cli/src/hierarchy/dispatch-loop.ts

## Design decisions

Resumed round: committed only, not pushed or rebased; the orchestrator pushes. A successful but not yet landed done/ verdict is accepted on purpose: that work can still finish, and `after` holds the task until it lands. The patch-coverage step of cli-verify measured the previous HEAD (5f73a6b), because this change was not yet committed when it ran. I left two files unstaged: the task file's status change to In Progress and the untracked .ai-sdlc/reviews/aisdlc-1890.jsonl.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (20476 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
