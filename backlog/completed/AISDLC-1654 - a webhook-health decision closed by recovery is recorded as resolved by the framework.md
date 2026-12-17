---
id: AISDLC-1654
title: 'fix(hierarchy): a webhook-health decision closed by recovery is recorded as resolved by the framework, not as an operator answer'
status: Done
assignee: []
created_date: '2026-12-16'
labels:
  - hierarchy
  - decisions
priority: medium
dependencies: []
references:
  - pipeline-cli/src/hierarchy/webhook-health.ts
  - pipeline-cli/src/hierarchy/webhook-health.test.ts
  - pipeline-cli/src/decisions/event-log.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: when webhook health recovers, `closeEpisode` in `webhook-health.ts` (about lines 274-286) appends a `makeOperatorAnsweredEvent` with `chosenOptionId: 'restart-feed'`, `by: 'operator-dispatch'` and rationale "webhook health recovered at <time>" for every open webhook decision. On 2026-12-16 DEC-0519 was closed this way at 16:01Z, after it had been routed to the operator, although the operator never answered it. The catalog, the operator digest and any count of operator answers therefore show an answer the operator did not give and an option nobody chose. The requirement stands: a decision closed because its condition cleared must say so. 2. Deleted: the synthetic `operator-answered` event. 3. Simplified: use the existing `decision-withdrawn` event type (`makeDecisionWithdrawnEvent`), as other board decisions closed by a cleared condition already do (DEC-0505), with the recovery time as its reason and `by: 'framework'` or the dispatch roster name. 4. Accelerated: none. 5. Automated: none.

**Change.** `closeEpisode` writes `decision-withdrawn` with reason "webhook health recovered at <time>" instead of `operator-answered`. Check the other board writers that close their own decisions on recovery (for example `stuck-pr-decision.ts`, `turn-budget.ts`, the tick-failure and capability decisions) and change any that also write `operator-answered` without an operator, in the same PR; list each one checked in the PR body. Events already written stay as they are (the log is append-only).

## Acceptance Criteria

- [x] #1 `webhook-health.test.ts`: recovery with an open webhook decision appends one `decision-withdrawn` event naming the recovery time, and no `operator-answered` event.
- [x] #2 The decision then reads as withdrawn in `cli-decisions show` and is not counted as an operator answer in `operator-digest`.
- [x] #3 The PR body lists every board writer checked and what changed in each.
- [x] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "decision log sync"` checked on 2026-12-16; no entries cited.
- **Evidence.** `.ai-sdlc/_decisions/events/2026-12-16T16-01-10.609Z__DEC-0519__operator-answered__713149a2cfa9.json` (`by: operator-dispatch`, rationale "webhook health recovered").
- **Records.** DEC-0519, DEC-0505 (withdrawn when its condition cleared), AISDLC-1343, DEC-0039 (authority comes from the operator's own answer).
- **Operator, 2026-12-16:** approved this title.

## Final Summary

## Summary

A recovered webhook-health decision is now recorded as `decision-withdrawn` by `framework`, with the recovery time as its reason, instead of as an operator answer. KPI-episode recovery had the same fault and is fixed the same way, and records written before this change still count as recovered.

## Changes

- pipeline-cli/src/hierarchy/webhook-health.ts
- pipeline-cli/src/hierarchy/webhook-health.test.ts
- pipeline-cli/src/kpi/episode.ts
- pipeline-cli/src/kpi/episode-view.ts
- pipeline-cli/src/kpi/episode.test.ts

## Design decisions

I found the commit already pushed and draft PR #3724 already open, so I made no new commit, push or PR. I re-ran build, test, lint and format:check in the worktree and all exited 0. origin/main had no commits beyond the branch, so no rebase was needed. The PR body lists every board writer checked and what changed in each.

Two things in the worktree are uncommitted and I left them alone: the task file's status change from To Do to In Progress, and the untracked .ai-sdlc/reviews/aisdlc-1654.jsonl. The task file has not been moved to backlog/completed/ in the commit.

The review file holds one non-blocking suggestion, not addressed here: the operator digest's Withdrawn section shows a 're-add the question' hint on recovery closures, where there is no question to re-add.

As noted in the PR body, the default `cli-decisions list` shows withdrawn records, so recovered ones now appear there.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
