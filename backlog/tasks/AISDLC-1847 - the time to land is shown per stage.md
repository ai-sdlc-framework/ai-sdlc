---
id: AISDLC-1847
title: 'feat(pipeline-cli): the time to land is shown per stage, with a target of one hour'
status: In Progress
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

- [ ] #1 For a fixed set of records the stages add up to the total time, with unknown time shown (test).
- [ ] #2 `cli-kpi status` prints the stages in text and JSON (test).
- [ ] #3 A new late KPI record names the largest stage (test).
- [ ] #4 The tick makes no more GitHub calls than before (test).
- [ ] #5 The target in `.ai-sdlc/kpi.yaml` is 1 and no other value changed.
- [ ] #6 `docs/operations/kpi.md` defines the stages.

## Context

- **Request.** The operator asked on 2026-12-28 that a pull request lands in about one hour instead of six, and that the longest gaps are found and reduced.
- **Measurement.** 97 task pull requests merged from 2026-12-25 to 2026-12-28: 183 of 269 hours were spent as a draft. In the draft stage 33% of the time no session was running, 31% an executor waited on a background command, 15% was writing code and 3% was review.
- **Knowledge store.** `cli-context query` returned no entries on 2026-12-28.
- **Decisions.** DEC-0702 is the open record of the late KPI.
