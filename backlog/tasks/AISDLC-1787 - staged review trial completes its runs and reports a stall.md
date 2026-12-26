---
id: AISDLC-1787
title: 'fix(pipeline-cli): the staged review trial completes its runs and reports a stall'
status: In Progress
assignee: []
created_date: '2026-12-26'
labels:
  - rfc-0052
  - review
  - bug
priority: high
dependencies: []
references:
  - pipeline-cli/src/review-risk-map/diff.ts
  - pipeline-cli/src/next-step/staged-round.ts
  - pipeline-cli/src/review-staged/pipeline.ts
  - pipeline-cli/src/review-staged/run-store.ts
  - pipeline-cli/src/hierarchy/handoff-table.ts
  - pipeline-cli/src/hierarchy/handoff-readers.ts
  - docs/operations/reviewer-dispatch-defaults.md
  - docs/operations/cli-hierarchy.md
---

## Description

**Problem.** The staged review trial (RFC-0052, AISDLC-679) needs 50 compared pull requests. `cli-reviews compare --bar` reports 6. On 2026-12-26 the run records under `.ai-sdlc/artifacts/_staged-review/` held 545 tasks:

| Last recorded status | Tasks |
| --- | --- |
| `fallback`, `no-safe-plan` | 484 |
| `planned` | 52 |
| `finalized` | 5 |
| `fallback`, `task-unreadable` | 4 |

**Cause of `no-safe-plan`.** git ends a `+++ b/<path>` header with a tab when the path contains a space. `parseUnifiedDiff` in `review-risk-map/diff.ts` keeps the tab, `isSafeRelativePath` refuses control characters, and no plan is accepted. A task pull request moves a backlog file whose name has spaces, so most of them stop here. Reproduced on two merged pull requests; removing the tab fixed both.

**Runs left at `planned`.** Session logs show `staged review fell back to the three-reviewer set (execute-failed)`. Why the `execute` phase fails is not known: `stagedCli` in `next-step/staged-round.ts` returns `null` on a non-zero exit and drops the exit code and stderr, and the run record stays at `planned`.

**Nobody was told.** The trial made almost no progress for seven weeks and no alert fired.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the switch decisions of RFC-0052 need the comparison, so the trial must finish or be ended on purpose. 2. Deleted: nothing. 3. Simplified: the path is corrected once, in the parser, and the path check stays as strict as it is. 4. Accelerated: nothing. 5. Automated: one stall row in the existing watchdog, last.

- **Tab.** The parser removes the single trailing tab that git adds to a `+++ b/` path. `isSafeRelativePath` is not changed.
- **Reason kept.** When a phase fails, the fallback reason and the run record carry the phase, the exit code and the end of stderr. A failed `execute` no longer leaves the record at `planned`.
- **`execute` failure.** Find the cause with that output, and fix it here. If the fix is large, the PR body names the cause with its evidence and the planner files the rest.
- **Stall row.** A `staged-trial` row in the hand-off table, outcome `report`, opens when the trial is on and the 10 most recent staged runs all ended without a finalized staged verdict. It names the count per reason and closes when a run is finalized. The threshold is a constant beside the row.

The three-reviewer set stays the gate throughout; this task changes no verdict and no switch.

## Acceptance Criteria

- [ ] #1 A diff produced by real git that renames a file with spaces in its name and changes its content gives the path without a tab, and the staged review plans it (test).
- [ ] #2 `isSafeRelativePath` still refuses a path with a tab or another control character (test).
- [ ] #3 A phase that exits non-zero gives a fallback reason and a run record with the phase, the exit code and the end of stderr (test).
- [ ] #4 The PR body states why `execute` failed, with the captured output of at least one run, and either the fix or the remaining work.
- [ ] #5 One staged run on a real task pull request that moves a backlog file with spaces reaches `finalized`; the PR body gives the task id.
- [ ] #6 The `staged-trial` row opens after 10 runs in a row without a finalized verdict, names the reasons, closes after a finalized run, and stays silent when the trial is off (tests).
- [ ] #7 `docs/operations/cli-hierarchy.md` lists the row, and `docs/operations/reviewer-dispatch-defaults.md` says where to read why a staged run stopped.
- [ ] #8 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** The operator asked on 2026-12-26 whether the trial had finished, and approved filing this task in the planner session that day.
- **Related.** AISDLC-679 (the trial and its two switch decisions), DEC-0665 (the reviewer cap for projects that add reviewers waits for the trial result).
- **Control.** The change restores a check that was meant to run and weakens none.
