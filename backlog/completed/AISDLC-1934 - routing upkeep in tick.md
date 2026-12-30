---
id: AISDLC-1934
title: 'fix(pipeline-cli): the hierarchy tick runs the price refresh, the routing proposal and the routing revert'
status: Done
assignee: []
created_date: '2026-12-29'
labels:
  - pipeline-cli
  - hierarchy
  - model-routing
  - rfc-0050
dependencies: []
assumes: [RFC-0050]
references:
  - spec/rfcs/RFC-0050-usage-ledger-and-model-routing.md
  - pipeline-cli/src/hierarchy/tick-jobs.ts
  - pipeline-cli/src/hierarchy/dispatch-loop.ts
  - pipeline-cli/src/cli/hierarchy.ts
  - pipeline-cli/src/orchestrator/price-refresh.ts
  - pipeline-cli/src/orchestrator/routing-proposal.ts
  - pipeline-cli/src/orchestrator/routing-revert.ts
  - pipeline-cli/src/routing/overrides.ts
  - pipeline-cli/src/routing/artifacts-dir.ts
  - docs/operations/model-routing.md
priority: high
dispatchable: true
---

## Description

**Problem.** RFC-0050 A6 and B5 need a daily price refresh, a weekly table proposal and an automatic move back to a stronger model (OQ-3). The only caller of all three is `cli-orchestrator` (`pipeline-cli/src/cli/orchestrator.ts`), the retired Conductor loop. The hierarchy tick, which replaced it, runs usage ingest only. On 2026-12-29 the operator machine had no `price-feed-state.json`, no `_routing/proposal-state.json` and no `pricing.feed` outcome in any capability state file. Separately, an override entry records no reason, which the Product sign-off made a condition.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: OQ-3 stands; a revert that never runs protects nothing. 2. Deleted: nothing new is built beside the three functions. 3. Simplified: they run as one more tick job. 4. Accelerated: detached, so the tick does not wait on the network. 5. Automated: this is the automation the RFC already approved.

- Add a tick job to `TICK_JOB_NAMES` that calls `runDailyPriceRefresh`, `runWeeklyRoutingProposal` and `runRoutingReverts`; each keeps its own once-a-day or once-a-week guard. A failure never stops the tick.
- Use the same artifacts directory as `resolveModel`, so an override the job writes is the one the resolver reads.
- Emit `ModelPriceChanged` and `ModelRoutingOverrideApplied` to the orchestrator event log.
- Add `reason` to `RoutingOverride`; the automatic revert writes the observed and evidence rates there. Entries without it stay valid.
- Update `docs/operations/model-routing.md`.

## Acceptance Criteria

- [x] #1 A test shows that one tick starts the job and that the job calls all three functions.
- [x] #2 A test shows that a failing price source leaves the tick green and reports `pricing.feed` as `degraded`.
- [x] #3 A test shows that an override written by the job changes what `resolveModel` returns in the same repository.
- [x] #4 A test shows that a written override carries a non-empty `reason`, and that an entry without `reason` is still read.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Source.** RFC-0050 A6, B5, OQ-3 and the Product review condition of 2026-11-25. Product (Alexander Kline) has signed; Design sign-off is pending and this task has no user-facing surface.
- **Related.** AISDLC-654, AISDLC-656 and AISDLC-659 built the functions.

## Final Summary

## Summary

The hierarchy tick now starts a detached model-routing job that runs the price refresh, the routing revert and the weekly routing proposal. Every written routing override now records a non-empty reason, and entries without one are still read.

## Changes

- docs/operations/model-routing.md
- pipeline-cli/src/cli/hierarchy.ts
- pipeline-cli/src/cli/hierarchy-model-routing-job.test.ts
- pipeline-cli/src/hierarchy/model-routing-job.ts
- pipeline-cli/src/hierarchy/tick-jobs.ts
- pipeline-cli/src/orchestrator/routing-revert.ts
- pipeline-cli/src/orchestrator/routing-revert.test.ts
- pipeline-cli/src/routing/overrides.ts
- pipeline-cli/src/routing/overrides.test.ts
- pipeline-cli/src/usage/route-commands.ts

## Design decisions

cli-verify passed before the rebase onto ef58893db and was not re-run afterwards; the pre-push hook ran after the rebase and passed with 100% patch coverage (54/54 lines). Beyond the ACs, Decisions filed by the job now take durable ids and are persisted like the tick's other decisions, which adds an optional newDecisionId to RouteDeps. The job starts only when the tick runs detached jobs, as the installed CLI does. /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1934/backlog/tasks/AISDLC-1934 - routing upkeep in tick.md has an uncommitted status change (To Do to In Progress) that was not made by my edits; I left it out of the commit, and the task file has not been moved to backlog/completed/.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (3393 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
