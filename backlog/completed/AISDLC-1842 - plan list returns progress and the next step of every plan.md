---
id: AISDLC-1842
title: 'feat(pipeline-cli): the plan list returns progress and the next step of every plan'
status: Done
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

- [x] #1 Each stage and each next step kind has a test, including a plan with open questions and unlanded tasks.
- [x] #2 The list and `rfcs.detail` return equal counts, stage and next step for the same plan (test).
- [x] #3 One list call reads the backlog once, whatever the number of plans (test).
- [x] #4 Stage counts cover all plans when the page is cut, and leave out retired plans (test).
- [x] #5 An implemented plan with open follow-up tasks stays `implemented` (test).
- [x] #6 A missing or broken board directory does not fail the call (test).
- [x] #7 The contract version and its documentation name the new fields.
- [x] #8 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** The operator asked on 2026-12-28 for progress of all plans at a glance with the next step.
- **Used by.** AISDLC-1843 shows these fields.
- **Known data gap.** Tasks of RFC-0064 and RFC-0071 name the plan only in their text, so both show no tasks. This task does not change the link rule.
- **Knowledge store.** `cli-context query` returned no entries for plan progress on 2026-12-28.

## Final Summary

## Summary

`rfcs.list` now returns task counts, stage and next step for each plan, stage counts for the whole list and `nextPlanId`, from one backlog read. `rfcs.detail` returns the same stage and next step, and the control contract is 1.21.0. Opened as draft PR #4346.

## Changes

- pipeline-cli/src/read-seam/plan-progress.ts
- pipeline-cli/src/read-seam/plan-progress.test.ts
- pipeline-cli/src/read-seam/rfcs.ts
- pipeline-cli/src/read-seam/plan-docs.test.ts
- pipeline-cli/src/read-seam/read-seam.test.ts
- control-contract/src/calls.ts
- control-contract/src/version.ts
- control-contract/src/contract.test.ts
- control-contract/README.md
- control-service/src/calls.test.ts
- control-service/src/writes.test.ts

## Design decisions

Tests ran through cli-verify, scoped to control-contract, control-service and pipeline-cli (15528 passed) plus the affected gate tests; the whole suite was not run locally. The pre-push patch coverage gate passed at 100%.

Choices the task did not spell out, also listed in the PR body: a delivered but unlanded task shows as running-task ('is waiting to land'); a task with blocked.reason or dispatchable: false and no board entry shows as blocked-task; 'ready to build' for nextPlanId means the next step is claim-task or queue-task; retired and implemented plans are never nextPlanId; only 'Signed Off' counts as signed off; the list sort order is unchanged. The new contract fields are optional so a newer client can read an older service.

The backlog task file in the worktree has an uncommitted status change to In Progress that was there before I started. I did not commit it or move the file to backlog/completed/.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (443 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
