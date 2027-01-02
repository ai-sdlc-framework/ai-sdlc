---
id: AISDLC-1949
title: 'feat(pipeline-cli): expected task cost is estimated from the usage ledger'
status: Done
assignee: []
created_date: '2026-12-29'
labels:
  - rfc-0062
  - phase-2
  - estimation
priority: low
dependencies: []
references:
  - spec/rfcs/RFC-0062-algorithm-improvement-directions.md
  - pipeline-cli/src/dispatch/ranking.ts
  - pipeline-cli/src/usage/scorecard-sources.ts
  - pipeline-cli/src/estimation/log-writer.ts
  - reference/src/usage/types.ts
assumes:
  - RFC-0062
---

## Description

**Problem.** The rank counts every task as cost 1, so critical-path length is a count of tasks. The token EWMA in `scheduling/calibration.ts` averages outliers in and has had no production caller since the subscription ledger was deleted.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the rank needs a cost estimate, the old store does not. 2. Deleted: `CalibrationStore` and its exports. 3. Simplified: one model, fed by the usage ledger that already records tokens per task. 4. Accelerated: no new recording. 5. Automated last: shadow comparison first.

- New module `pipeline-cli/src/estimation/cost-model.ts` (new): log-normal model on the ratio of actual cost to the size midpoint, median and P90, with a Huber-weighted update.
- Fallbacks: size midpoint with no data, 1 with no estimate.
- The rank can use the median as cost. It first runs in shadow: log where the cost-weighted order differs from the count order.
- Delete `orchestrator/src/scheduling/calibration.ts` and its exports.

## Acceptance Criteria

- [x] #1 A single large outlier moves the median less than it moves a mean (test).
- [x] #2 Median and P90 are returned for a fixture ledger; both fallbacks are tested.
- [x] #3 The claim order is unchanged and one shadow line names the first divergence or says identical.
- [x] #4 `pnpm dark-code:check` passes.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** RFC-0062 Phase 2, token estimate row and Design Details `c(u)`.

## Final Summary

## Summary

Added a log-normal, Huber-weighted task cost model fed by the usage ledger, and a shadow line in `cli-dispatch board` comparing the cost-weighted order with the count order; the claim order is unchanged. Removed `CalibrationStore` and its exports. Draft PR opened.

## Changes

- backlog/tasks/AISDLC-1949 - cost estimate log normal.md
- docs/operations/cli-hierarchy.md
- orchestrator/src/index.ts
- orchestrator/src/scheduling/calibration.ts
- orchestrator/src/scheduling/coverage-gaps.test.ts
- orchestrator/src/scheduling/index.ts
- orchestrator/src/scheduling/scheduling.test.ts
- orchestrator/src/scheduling/types.ts
- pipeline-cli/src/cli/dispatch.ts
- pipeline-cli/src/dispatch/board.ts
- pipeline-cli/src/dispatch/cost-shadow.test.ts
- pipeline-cli/src/dispatch/cost-shadow.ts
- pipeline-cli/src/dispatch/ranking.ts
- pipeline-cli/src/estimation/cost-model.test.ts
- pipeline-cli/src/estimation/cost-model.ts
- pipeline-cli/src/usage/scorecard-sources.ts
- scripts/clock-baseline.json

## Design decisions

The last full cli-verify run passed build and the orchestrator and pipeline-cli tests (21548), and failed only the gate step on clock discipline (a direct `new Date()` in cost-shadow.ts). After that fix I did not re-run cli-verify as a whole: the gate tests, rfc, dark-code, parity, git-env, publishable, knowledge, lint and format checks each passed, as did the targeted vitest files and the pre-push hook. Assumptions: size midpoints in minutes are XS 5, S 17.5, M 42.5, L 90, XL 180, because RFC-0016 gives only ranges. An unsized task costs 1 as the task specifies, which makes it nearly free next to sized tasks in the shadow order; settle this before switching the order on. `@ai-sdlc/orchestrator` loses public exports. `docs/api-reference/parallel-execution.md` still describes the RFC-0010 estimate events. The task file stays in backlog/tasks/ with status In Progress; I removed its reference to the deleted file.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (7511 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
