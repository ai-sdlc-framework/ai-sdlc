---
id: AISDLC-1966
title: 'fix(pipeline-cli): no row of a replaced gate run decides the state of a pull request'
status: In Progress
assignee: []
created_date: '2026-12-29'
labels:
  - dispatch
  - ci
priority: high
dependencies: []
references:
  - pipeline-cli/src/hierarchy/pr-state.ts
  - pipeline-cli/src/hierarchy/pr-state.test.ts
  - pipeline-cli/src/hierarchy/reconcile.ts
  - pipeline-cli/src/hierarchy/reconcile.test.ts
  - pipeline-cli/src/hierarchy/gate-run.ts
---

## Description

**Problem.** A push followed by the ready flip starts two gate runs, and the newer one cancels the older one (AISDLC-1844). Dispatch then reads a green pull request as `cancelled-or-infra`, tries to rerun a run that needs no rerun, and routes the pull request to the planner. #4458 and #4461 did this on 2026-12-29 within an hour.

**Cause 1, after the newer run passed.** `supersededByOtherRun` drops a row of the cancelled run only when the newer run has a row of the same name, or when the name still holds `${{ }}` (AISDLC-1895). The cancelled run reports the matrix job as `Integration Tests`; the newer run reports `Integration Tests (pipeline-cli)` and `Integration Tests (orchestrator)`. The names never match, so the cancelled row stays.

**Cause 2, while the newer run is starting.** The pull request can be read before the newer run has any row. `retrigger-once` then asks for a rerun of the newest gate run although that run is queued or in progress. The rerun fails and counts as a failed attempt.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a cancelled run matters only when no other run of its workflow replaced it. 2. Deleted: the comparison of names once the replacing run has finished, with the special case for `${{ }}` names. 3. Simplified: one rule for the whole run instead of one per name shape. 4. Accelerated: a green pull request is armed at once. 5. Automated last: no new automation.

- When a replacing run of the same workflow on this head was not cancelled and has finished its rollup, drop every non-success row of the cancelled run, whatever its name. The rows of the replacing run decide.
- Remove `UNEXPANDED_NAME_RE` and its branch, which the rule above covers.
- Before `retrigger-once` reruns the gate, read the status and conclusion of the newest gate run. When it is queued, in progress or successful, do nothing and count no failed attempt.

**Not in this task.** A cancelled job of another workflow, such as the macOS jobs of Service archive that get no runner.

## Acceptance Criteria

- [ ] #1 With the check rows of #4458 (a cancelled run with `Integration Tests`, a passing run with the two expanded names), an armed CLEAN pull request classifies as `armed-clean` (test).
- [ ] #2 The existing AISDLC-1895 cases pass without `UNEXPANDED_NAME_RE` (test).
- [ ] #3 A failure in the replacing run still classifies as `real-failure` (test).
- [ ] #4 A cancelled run that no other run replaced still classifies as `cancelled-or-infra`, and so does a cancelled job of another workflow (test).
- [ ] #5 `retrigger-once` starts no rerun and counts no failed attempt while the newest gate run is queued, in progress or successful; it reruns a newest run that was cancelled (test).
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Evidence.** The built `classifyPr` was run on 2026-12-29 on the real check rows of #4458, #4445 and #4435. All three gave `cancelled-or-infra` with `Integration Tests` as the only row left. Without that row all three gave `armed-clean`.
- **How often.** 28 of the 60 newest landing records passed through `cancelled-or-infra` at least once. Not every one was checked for this cause.
- **Runs.** #4458: 52625196217 (cancelled) and 52625198443 (passed). #4461: 52633762206 (cancelled) and 52633769062 (in progress when the rerun was tried).
- **History.** AISDLC-724, 1382, 1462, 1712, 1851 and 1895 each fixed one shape of this fault.
- **Control.** The replacing run's own result still decides, so no control is loosened (class a).
