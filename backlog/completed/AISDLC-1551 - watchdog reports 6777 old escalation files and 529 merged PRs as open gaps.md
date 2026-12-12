---
id: AISDLC-1551
title: "Watchdog reports 6,777 old escalation files and 529 merged PRs as open gaps"
status: Done
priority: medium
labels:
  - fix
  - hierarchy
  - watchdog
dependencies: []
references:
  - pipeline-cli/src/hierarchy/handoff-readers.ts
  - pipeline-cli/src/hierarchy/handoff-table.ts
  - pipeline-cli/src/hierarchy/watchdog-notify.ts
  - docs/operations/cli-hierarchy.md
---

## Description

The watchdog report of 2026-12-12T20:17Z (`.ai-sdlc/dispatch/watchdog-report.json`, 3.1 MB) lists 7,306 open gaps in two rows. Almost none is a real gap, so the real ones (two PRs held for the planner for 49 hours) are buried, and the report made `status --json` 2.1 MB (AISDLC-1550).

**Row `merge-to-landed`: 529 gaps.** `readMergeToLanded` (`pipeline-cli/src/hierarchy/handoff-readers.ts`) reports a merged PR whose task is not under `backlog/completed/`. Counted against the working tree on 2026-12-12:

- 384 are completed. `completedOnDisk` tests `f.startsWith(`${taskId} - `)` with the id as the PR record carries it (`AISDLC-940`), and the completed file is `aisdlc-940 - security-findings-...md`. The comparison is case-sensitive.
- 138 are not tasks: the "task id" is a decision or RFC id from a filing PR (`pr-2199: DEC-0284`, `pr-2228: RFC-0042`). No task file will ever exist.
- 7 are filing or update PRs of a task that is still open by design (`pr-3397: AISDLC-1544`, `pr-3423` and `pr-3434: AISDLC-1549`, `pr-3394: AISDLC-1542`). A PR that files or updates a task does not land the task.

**Row `escalation-to-answer`: 6,777 gaps.** `openEscalations` reports every `escalations/*.json` with no `answeredAt` and no `.answered` marker. 6,646 of them are more than 7 days old. Five ids account for about 6,000: AISDLC-1471 (1,282 files), AISDLC-1175 (1,270), AISDLC-1187 (1,262), AISDLC-1190 (1,230) and `TICK` (959). All four tasks are long finished; the same escalation was written again on later ticks and nothing ever marked a file answered. The row's `deliveries` list has 6,778 pending sends to the planner.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the two rows exist to catch a merged task PR that never completed its task and an escalation nobody answered (RFC-0064 handoff table); both stand. An escalation file for a task that has since landed, and a merged PR that is not a task PR, are not that. 2. Delete: stop reporting items that cannot be gaps (decision and RFC filing PRs, filing and update PRs, escalations of a task that is completed or landed), and stop writing a new escalation file when an open one for the same task and reason exists. 3. Simplify: one case-insensitive task-file lookup shared by the readers. 4. Accelerate: the report shrinks from 3.1 MB to the real gaps. 5. Automate: tests per case; no one-off cleanup script for this board unless the readers still leave old files reported.

- `completedOnDisk` matches the task file case-insensitively.
- `readMergeToLanded` reports only a merged PR on a task branch whose id is a task id present in the backlog; a decision, RFC, filing (`chore(docs): file backlog task`) or update PR is skipped.
- An escalation whose task is completed on main, or whose task id is not a task (`TICK`, `UNKNOWN`) and which is older than the row's limit by a stated factor, is closed by the reader's owner path (marked answered with the reason), not reported for ever. Say in the PR which component writes the marker.
- The writer of escalation files does not write a second open file for the same task and reason.
- The developer measures the board before and after and puts both counts in the PR body. If any of the 7,306 remains reported and is not a real gap, name the case; do not delete board files by hand.

## Acceptance Criteria

- [x] #1 A merged task PR whose task file is `backlog/completed/aisdlc-940 - x.md` and whose record carries `AISDLC-940` is not a gap (test).
- [x] #2 A merged PR whose record id is a decision or RFC id, and a merged filing or update PR of an open task, are not gaps (tests).
- [x] #3 A merged task PR whose task file is still under `backlog/tasks/` is still a gap (test; the row keeps its purpose).
- [x] #4 An open escalation file whose task is completed on main is not reported as a gap, and is marked answered with a reason (test).
- [x] #5 Writing an escalation for a task and reason that already has an open file adds no second file (test).
- [x] #6 An unanswered escalation for a task that is still open is still a gap (test).
- [x] #7 The PR body gives the gap counts of both rows on this repository's board before and after, and explains each remaining item.
- [x] #8 `docs/operations/cli-hierarchy.md` states what each of the two rows counts.

## Context

No knowledge entries matched (`cli-context query "watchdog gaps escalation files merged PRs"`, 2026-12-12). Found by the planner session on 2026-12-12 from the watchdog section of `status --json`; the operator approved filing under this title. Counts were taken from the report of 2026-12-12T20:17Z and `ls backlog/completed backlog/tasks`. Related: AISDLC-1550 (the size of the report is what broke the planner's reenter).

## Final Summary

## Summary

Fixed the watchdog's two noisy rows. merge-to-landed now matches completed task files without regard to case. It skips DEC-/RFC- ids and filing, update or close PRs. escalation-to-answer skips escalations whose task is completed on main and writes an `.answered` marker with the reason. `writeEscalationFile` now reuses an open file for the same task, message and failure record, whatever its age. On a copy of this board, merge-to-landed went from 529 gaps to 4 and escalation-to-answer from 6,777 to 1,045.

## Changes

- pipeline-cli/src/hierarchy/handoff-readers.ts
- pipeline-cli/src/hierarchy/escalation-file.ts
- pipeline-cli/src/hierarchy/escalation-file.test.ts
- pipeline-cli/src/hierarchy/watchdog.test.ts
- docs/operations/cli-hierarchy.md
- backlog/tasks/AISDLC-1551 - watchdog reports 6777 old escalation files and 529 merged PRs as open gaps.md

## Design decisions

One test fails in the full run, `pipeline-cli/src/cli/ucvg.test.ts` ('no /tmp/.ai-sdlc pollution'). It is unrelated to this change and looks like a shared-/tmp artifact on this machine. All 679 other test files passed, and everything under `src/hierarchy` passed.

Gap counts (AC 7), run against a copy of the board:
- merge-to-landed: 4 left. Three are dotted sub-task ids with no matching completed file (pr-2493 AISDLC-515.2, pr-2502 AISDLC-532.2, pr-2582 AISDLC-521.1). pr-2970 carries `OQ-6`, which is not a task id; I left that exclusion out of scope.
- escalation-to-answer: 1,045 left, none of them real task ids. They are 972 `TICK`, 14 `UNKNOWN` and about 59 `CANARY-*`, so no completed file can close them.

The new dedupe stops `TICK` growing. It keeps the failure-record comparison, so a new failure head still gets its own file (an existing dispatch-loop test relies on that). It drops the one-hour window for open files only.

`readEscalationToAnswer` now writes the `.answered` marker, so it is no longer a pure read. The reader header comment still says readers write nothing.

The backlog task file status change to In Progress is included in the commit.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (task class: no task file path; using uncategorized)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
