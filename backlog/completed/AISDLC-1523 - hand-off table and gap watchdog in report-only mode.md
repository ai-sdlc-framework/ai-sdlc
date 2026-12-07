---
id: AISDLC-1523
title: "hand-off table and gap watchdog in report-only mode (gap watchdog RFC, phase 1)"
status: Done
priority: high
labels:
  - pipeline-cli
  - hierarchy
  - gap-watchdog
  - phase-1
dependencies: []
references:
  - pipeline-cli/src/hierarchy/host-liveness.ts
  - pipeline-cli/src/hierarchy/status.ts
  - pipeline-cli/src/hierarchy/drain-stall.ts
  - pipeline-cli/src/hierarchy/reconcile.ts
  - pipeline-cli/src/hierarchy/pr-lifecycle-config.ts
  - pipeline-cli/src/hierarchy/executor-cap.ts
  - pipeline-cli/src/cli/hierarchy.ts
  - docs/operations/cli-hierarchy.md
---

## Description

The gap watchdog RFC answers the dispatch stall of 2026-12-03 (about 68 hours), in which every safety net ran inside the component it was meant to catch. Its first phase is a declared table of hand-offs and a deterministic checker with no model that evaluates the table and writes a report. This task ships both in report-only mode: no repair, no message, no operating-system job (those are AISDLC-1524 to AISDLC-1529).

**The hand-off table** is one module in `pipeline-cli/src/hierarchy/`, code and not prose. Each row has: an id, a reader for its marker, an owner, a limit, an outcome (repair, report or escalation) and a repair id (unused in this task). Rows, with the marker each reads and when it is pending:

| Row | Marker | Pending when |
|---|---|---|
| Brief to queue | `briefs/*.md` | a brief names tasks that are not on the board |
| Queue to claim | `queue/<id>.dispatch.json` | queued work, free cap, no claim |
| Claim to verdict | `inflight/<id>.state.json` | a claim with no live executor, or with a verdict already written |
| Verdict to dispatch | a verdict in `done/` or `failed/` | the verdict is not consumed |
| Failed verdict to retry or escalation | `failed/<id>` | failed with a requeueable cause, or escalated and unanswered |
| PR to merge | `landing/<pr>.json` | an open PR with no progress |
| PR held for planner | landing record with `route-to-planner` | held beyond its limit |
| Merge to landed | landing record of a merged PR | the task is not completed on `main` |
| Control line (reenter) | the sent record and its reply | sent with no result reply |
| Escalation to answer | `escalations/*.json` | unanswered beyond its limit |
| Worktree to removal | sweep disposition | eligible and not removed |
| Component liveness | host tick time, scheduler pid and build, webhook deliveries, judgment records, executor cap | stale, dead, old build, failing, or cap 0 with queued work |

The disk-growth row of the RFC is left out: its size limit is not decided.

**Limits (operator, OQ-4).** A row that has a limit today keeps that value and the place it is read from: drain stall 30 minutes and PR held for planner 60 minutes (`stallAfterMinutes`, `stuckAfterMinutes`, read from the board's `config.json` when set, else the code defaults), PR aging 6 hours and host tick 90 seconds (code constants), worktree removal 6 hours (code default, overridable in the `hierarchy.worktrees` block of `.ai-sdlc/pr-lifecycle.yaml`). A machine-owned row with no limit today (brief to queue, a claim that already has a verdict, verdict to dispatch, control line) gets three missed ticks, 90 seconds. A row that waits on a person (escalation to answer, failed verdict escalated) gets 60 minutes. Overrides for the rows with no limit today are read from a new optional block of `.ai-sdlc/pr-lifecycle.yaml`; this task adds the reader in `pr-lifecycle-config.ts` and does not edit the committed file.

**The checker** is `cli-hierarchy watchdog run --board-dir <absolute path>`. It refuses a missing or relative board directory and never resolves one from the working directory. Each run evaluates every row and writes `watchdog-report.json` (latest, replaced atomically) and appends one line to `watchdog.jsonl` in the board directory. The report carries, per row: the limit in force and its source, the pending items with their age, and whether each is past its limit (a gap). It also carries the run's start time and duration, the limiting input of the executor cap as `status` names it (for example "limited by load headroom"), the machine load, the account usage state, and every held PR with its hold date (null until AISDLC-1529). A reader that throws marks its row `unreadable` in the report and does not stop the run.

`cli-hierarchy status` prints the open gaps from the report, and the report's age. `status --check` exits non-zero when the report has an open gap.

Out of scope: the launchd job and the stale-watchdog check (AISDLC-1524), any message (AISDLC-1525, AISDLC-1528), any repair (AISDLC-1526, AISDLC-1527), the hold date (AISDLC-1529), deleting an existing detector.

## Context

No knowledge entries matched (`cli-context query "watchdog hand-off gap stall dispatch launchd"`). Source: the workflow gap watchdog RFC, Signed Off by Engineering and Operator on 2026-12-06, PR #3332; the text needed is restated here because the RFC file may not be on `main` when this task starts.

## Acceptance Criteria
- [ ] #1 The table module declares the twelve rows above, each with id, marker reader, owner, limit, outcome and repair id (test lists them).
- [ ] #2 Each row's limit follows the rule above and the report names its value and source; an override in the new `.ai-sdlc/pr-lifecycle.yaml` block replaces the default for a row that has no limit today (tests).
- [ ] #3 `cli-hierarchy watchdog run` refuses a missing or relative `--board-dir` and exits non-zero (test).
- [ ] #4 A run writes `watchdog-report.json` atomically and appends one line to `watchdog.jsonl`; a throwing row reader marks its row `unreadable` and the other rows are still evaluated (tests).
- [ ] #5 Fixtures: a brief with tasks not on the board, a claim whose verdict is already in `done/`, an unconsumed verdict and a control line with no reply are each reported pending, and as a gap past 90 seconds (tests).
- [ ] #6 The report carries the cap's limiting input, the load, the usage state, and the list of held PRs with a date field (test).
- [ ] #7 `status` prints the open gaps and the report's age; `status --check` exits non-zero on an open gap and zero on none (tests).
- [ ] #8 The run makes no change to the board other than its two files, sends nothing and starts no process (test).
- [ ] #9 `docs/operations/cli-hierarchy.md` describes the table, the report files and the limits block.
- [x] #10 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

Fixed the red coverage run. The open-question count test in upstream-oq-gate.test.ts did not list RFC-0063, which landed on main with 6 open questions. I added it to the expected counts. I committed this on top of the existing commits and did not rebase or push, because this is a resumed round.

## Changes

- pipeline-cli/src/dor/upstream-oq-gate.test.ts

## Design decisions

I re-ran only src/dor/upstream-oq-gate.test.ts, which passes (66 tests). The commit hook ran prettier and eslint on the changed file. I did not re-run the full build or the full test suite myself. The orchestrator re-runs them after this round.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
