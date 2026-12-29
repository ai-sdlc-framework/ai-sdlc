---
id: AISDLC-1847
title: 'feat(pipeline-cli): the time to land is shown per stage, with a target of one hour'
status: Done
assignee: []
created_date: '2026-12-28'
labels:
  - pipeline-cli
priority: high
dependencies: []
references:
  - pipeline-cli/src/kpi/flow.ts
  - pipeline-cli/src/kpi/episode.ts
  - pipeline-cli/src/cli/kpi.ts
  - .ai-sdlc/kpi.yaml
  - docs/operations/kpi.md
---

## Description

**Problem.** The time-to-land KPI gives one number. It rose from about 1.1 to about 6 hours (90th percentile) in four days, and nothing said which stage grew. Finding the cause took a manual analysis of session records.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the owner of a late KPI needs the stage, not a longer list of pull requests. 2. Deleted: the manual analysis. 3. Simplified: four stages that add up to the total. 4. Accelerated: the cause is visible when the KPI is late. 5. Automated: the breakdown, after its definition is tested.

- `cli-kpi status` prints the median and 90th percentile per stage for the KPI window: work in progress, waiting for a verify slot, nobody working, and ready until merged (with CI time inside it). Use the timing log, the board and the pull request data that the tick already reads. Add no GitHub call per tick.
- State what cannot be measured as unknown. Do not put it in another stage.
- A late KPI record names the stage with the largest share and its value.
- Set the `time-to-land` target in `.ai-sdlc/kpi.yaml` to 1 hour. The operator asked for one hour on 2026-12-28. This task may change that one value and nothing else under `.ai-sdlc/`.

## Acceptance Criteria

- [x] #1 For a fixed set of records the stages add up to the total time, with unknown time shown (test).
- [x] #2 `cli-kpi status` prints the stages in text and JSON (test).
- [x] #3 A new late KPI record names the largest stage (test).
- [x] #4 The tick makes no more GitHub calls than before (test).
- [x] #5 The target in `.ai-sdlc/kpi.yaml` is 1 and no other value changed.
- [x] #6 `docs/operations/kpi.md` defines the stages.

## Context

- **Request.** The operator asked on 2026-12-28 that a pull request lands in about one hour instead of six, and that the longest gaps are found and reduced.
- **Measurement.** 97 task pull requests merged from 2026-12-25 to 2026-12-28: 183 of 269 hours were spent as a draft. In the draft stage 33% of the time no session was running, 31% an executor waited on a background command, 15% was writing code and 3% was review.
- **Knowledge store.** `cli-context query` returned no entries on 2026-12-28.
- **Decisions.** DEC-0702 is the open record of the late KPI.

## Final Summary

## Summary

`cli-kpi status` now shows the time to land per stage, with unrecorded time shown as unknown. A new `kpi:time-to-land` record names the largest stage, and the target is 1 hour. Draft PR 4354 is open.

## Changes

- .ai-sdlc/kpi.yaml
- docs/operations/kpi.md
- pipeline-cli/src/kpi/stages.ts
- pipeline-cli/src/kpi/stages.test.ts
- pipeline-cli/src/kpi/flow.ts
- pipeline-cli/src/kpi/flow.test.ts
- pipeline-cli/src/kpi/episode.ts
- pipeline-cli/src/kpi/episode.test.ts
- pipeline-cli/src/cli/kpi.test.ts

## Design decisions

cli-verify passed before the rebase onto origin/main. The pre-push run after the rebase exited 0, with patch coverage 176/176 lines.

Limits of the numbers: stages are per checkout and start with this change, so PRs this checkout never sampled read as unknown until the 7-day window turns over. 'Nobody working' is sampled at each PR snapshot, from a running executor in the roster or a claim or session heartbeat at most 30 minutes old.

AC4 is tested on the tick's KPI refresh function with a fake gh on PATH, not on the whole dispatch tick; dispatch-loop.ts is unchanged.

Effect of the new target: the late-pr alarm uses the same value, so at 1 hour it raises a record for far more open PRs. Only those that no board event explains are routed to their owner.

The task file in the worktree has an uncommitted status change (To Do to In Progress) that was there when I started. I left it out of the commit and did not move the file to backlog/completed/.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (6790 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
