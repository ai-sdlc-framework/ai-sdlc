---
id: AISDLC-1907
title: 'feat(pipeline-cli): tokens per run and per agent type from the run record'
status: To Do
assignee: []
created_date: '2026-12-29'
labels:
  - pipeline-cli
  - usage
  - rfc-0072
priority: low
dependencies:
  - AISDLC-1903
assumes: [RFC-0072, RFC-0050]
references:
  - spec/rfcs/RFC-0072-agent-run-history.md
  - reference/src/usage/types.ts
  - reference/src/usage/reader.ts
  - pipeline-cli/src/usage/ingest-claude.ts
  - docs/operations/usage-ledger.md
---

## Description

**Problem.** The usage ledger infers a task from folder and branch, and only 7.6 percent of the December rows surveyed for the RFC name one. Nobody can say what an attempt used, or which agent type used it.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: comparing attempts needs totals per run. 2. Deleted: money per run, because a subscription has no price per call. 3. Simplified: a join at read time; the ledger and its records do not change. 4. Accelerated: only the ledger months that the runs cover are read. 5. Automated last: totals only; no ranking and no alert.

- Join ledger rows to a run by session id and agent id. A session that served more than one run is split by the time of each claim.
- `cli-runs show` prints the tokens of the run, in total and per agent type. `cli-runs list` gets a total per attempt, and per task when one task is asked for, so attempts can be compared. Both have the figures in `--json`.
- A run whose sessions have no ledger rows shows "not recorded", never zero.

**Not in this task.** Figures in the desktop app, and any change to `cli-usage`.

## Acceptance Criteria

- [ ] #1 The total of a run is the sum of the rows of its sessions and subagents, per token class (test).
- [ ] #2 Rows of one session with two runs are split at the claim times, and no row counts twice (test).
- [ ] #3 The totals per agent type add up to the total of the run (test).
- [ ] #4 A run without ledger rows shows "not recorded" (test).
- [ ] #5 No amount of money is printed, and no ledger file is changed (test).
- [ ] #6 `docs/operations/usage-ledger.md` says how tokens per run are computed.
- [ ] #7 `pnpm build && node pipeline-cli/bin/cli-verify.mjs`, `pnpm lint` and `pnpm format:check` pass.

## Context

- **Authority.** RFC-0072, all five open questions answered by the planner on 2026-12-28 (DEC-0738 to DEC-0742); signed off by the operator on 2026-12-29 (#4437).
- **Source.** RFC-0072, section "Tokens and comparison" and implementation phase 5.
- **Knowledge store.** `cli-context query "run history record transcript reader"` returned no entry on 2026-12-29.
