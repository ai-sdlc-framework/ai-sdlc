---
id: AISDLC-1722
title: 'fix(pipeline-cli): duplicate gate run alarm ignores runs whose jobs were all skipped'
status: Done
assignee: []
created_date: '2026-12-24'
labels:
  - pipeline-cli
  - kpi
priority: medium
dependencies: []
references:
  - pipeline-cli/src/kpi/pr-alarms.ts
  - pipeline-cli/src/kpi/pr-alarms.test.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the `duplicate-gate-run` alarm exists to show gate work done twice. A run in which every job was skipped did no gate work. 2. Deleted: a false alarm, and the decision each one opens. 3. Simplified: no new setting and no list of workflow names. 4. Accelerated: nothing. 5. Automated: none.

**Problem.** Since the Actions policy of DEC-0639, `untrusted-pr-gate.yml` starts on every pull request event and skips all its jobs on a same-repository pull request. A push followed by the ready flip therefore makes two runs on one head. `judgeDuplicate` leaves out only a finished run whose single non-skipped job is `Detect Changes`, so a run with no non-skipped job is counted. Observed: DEC-0641 (PR #3973) and DEC-0643 (PR #3977, runs 51650050438 and 51650057969, both skipped).

**Change.** In `judgeDuplicate`, do not count a finished run whose job list was read, is not empty, and holds only skipped jobs. A run whose jobs could not be read, or whose job list is empty, is still counted. A run that is still going is handled as today. Update the comment at the top of the file.

## Acceptance Criteria

- [x] #1 Two finished runs of one workflow on one head, with every job skipped in both, raise no alarm.
- [x] #2 Two runs that each ran a gate job still raise the alarm.
- [x] #3 A run whose jobs are unreadable, or whose job list is empty, is still counted.
- [x] #4 One all-skipped run plus one run that did gate work raises no alarm; one all-skipped run plus two that did gate work does.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Records.** DEC-0639 (the Actions policy), DEC-0563 (draft runs are not counted), DEC-0641 and DEC-0643 (the false alarms), AISDLC-1594, AISDLC-1668 and AISDLC-1677 (earlier work on this alarm).

## Final Summary

## Summary

The duplicate-gate-run alarm no longer counts a finished run whose listed jobs were all skipped. New tests cover the all-skipped, mixed, empty-job-list and still-running cases; draft PR #3989 is open.

## Changes

- pipeline-cli/src/kpi/pr-alarms.ts
- pipeline-cli/src/kpi/pr-alarms.test.ts

## Design decisions

The backlog task file has an uncommitted status change in the worktree (To Do to In Progress). I did not make it and left it out of the commit, so the task file has not been moved to backlog/completed/. The commit uses the Co-Authored-By trailer from the task template and CLAUDE.md.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (cli-hierarchy orient: use 'orient --role planner')
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
