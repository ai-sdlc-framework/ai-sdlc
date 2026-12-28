---
id: AISDLC-1842
title: 'feat(pipeline-cli): the plan list returns progress and the next step of every plan'
status: To Do
assignee: []
created_date: '2026-12-28'
labels:
  - pipeline-cli
  - control-contract
  - control-service
priority: high
dependencies: []
references:
  - pipeline-cli/src/read-seam/rfcs.ts
  - pipeline-cli/src/read-seam/plan-docs.ts
  - control-contract/src/calls.ts
  - control-service/src/handlers.ts
---

## Description

**Problem.** Nobody can see at a glance how far all plans are or what each one needs next. A client must call `rfcs.detail` for each plan, about 19 seconds for 63 plans on 2026-12-28, and no call returns a next step.

**Cause.** `listRfcs` returns only the id, title, lifecycle and open question count. `rfcDetail` counts the tasks but reads the whole backlog again on each call.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a total of tasks is not progress. On 2026-12-28 it gives 777 of 794, while only 26 of 58 current plans are implemented, so plans are counted by stage. 2. Deleted: no second source of plan state and no stored percentage. 3. Simplified: one function derives stage and next step from data that exists. 4. Accelerated: one backlog read serves the whole list. 5. Automated: nothing.

- Add to each item of `rfcs.list`: `taskTotal`, `landedCount`, `stage` and `next` (a kind, a short text and, when it names one, a task or question id). Use the link and landed rules of `rfcDetail`.
- Add counts per stage for the whole list and `nextPlanId`, so a cut page still shows correct totals.
- Stage, first match: `retired` (superseded or archived, not in the totals), `implemented`, `decide` (open questions), `building` (unlanded tasks), `no-tasks`, `close` (all tasks landed but not implemented).
- Next step, by stage: `decide` names the open question. `building` takes the first match of failed task, running task, task ready to claim, task not queued, blocked task with its reason. `no-tasks` says to sign off, or to link or file the tasks when it is signed off. `close` says to sign off, or to mark the plan as implemented.
- `nextPlanId` is the first plan in list order with a failed task, else with an open question, else ready to build, else ready to close.
- Read the board state from the board files. Without a readable board, tasks count as not queued and the list still works.
- `rfcs.detail` returns the same `stage` and `next`.

## Acceptance Criteria

- [ ] #1 Each stage and each next step kind has a test, including a plan with open questions and unlanded tasks.
- [ ] #2 The list and `rfcs.detail` return equal counts, stage and next step for the same plan (test).
- [ ] #3 One list call reads the backlog once, whatever the number of plans (test).
- [ ] #4 Stage counts cover all plans when the page is cut, and leave out retired plans (test).
- [ ] #5 An implemented plan with open follow-up tasks stays `implemented` (test).
- [ ] #6 A missing or broken board directory does not fail the call (test).
- [ ] #7 The contract version and its documentation name the new fields.
- [ ] #8 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** The operator asked on 2026-12-28 for progress of all plans at a glance with the next step.
- **Used by.** AISDLC-1843 shows these fields.
- **Known data gap.** Tasks of RFC-0064 and RFC-0071 name the plan only in their text, so both show no tasks. This task does not change the link rule.
- **Knowledge store.** `cli-context query` returned no entries for plan progress on 2026-12-28.
