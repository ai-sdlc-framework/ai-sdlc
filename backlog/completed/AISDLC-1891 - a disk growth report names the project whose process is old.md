---
id: AISDLC-1891
title: 'fix(hierarchy): a watchdog report on an old plugin process names its project and wakes no idle planner'
status: Done
assignee: []
created_date: '2026-12-28'
labels:
  - hierarchy
  - watchdog
priority: high
dependencies: []
references:
  - pipeline-cli/src/hierarchy/disk-report.ts
  - pipeline-cli/src/hierarchy/handoff-readers.ts
  - pipeline-cli/src/hierarchy/watchdog-notify.ts
---

## Description

**Problem.** The disk growth row reports every process on this machine that runs an older plugin version. The report goes to the planner of whichever board measured it, and the message is cut off before the name of the project. The visible advice is then `cli-hierarchy restart --all`, which reads as an order to restart the sessions of the project that received it.

**Evidence.** On 2026-12-29 at about 06:20Z the planner of this repository got five such items. Four of the five processes had exited when it looked a few minutes later. The fifth was the webhook receiver of another project (arcana-website), which was running. Following the visible advice here would have restarted the sessions of five running tasks and changed nothing about that receiver.

**Second evidence, wrong version (2026-12-29 at about 06:37Z).** Report 1798526251003-p44yc1 named eight processes as older than "installed 0.58.0". Four had exited. Two of the other four belong to ai-sdlc-enterprise, which has no install of its own and uses the user install, version 0.57.0. They run exactly the version their project has, so a restart changes nothing. The cause is in `disk-report.ts`: each process is compared with the newest version installed for any project on the machine. The same report counted four plugin cache versions against a limit of 3, but did not say that each one is installed somewhere or in use, so nothing could be removed.

**Third evidence, idle token use (2026-12-31).** The operator asked that idle sessions use as few tokens as possible. While the budget hold was on and no executor ran, the planner of this repository was woken at 20:36Z, 21:36Z and 22:36Z, each time by a report whose new items were old plugin processes or cache versions. Each wake reads the whole planner context again, about 126,000 tokens on average. AISDLC-1969 already keeps information from waking the planner, but a new process id counts as a new gap that needs action, so this row still wakes it.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a process that keeps old code for days is worth a report, because old code causes faults that look like new ones. That holds only for a process that stays. 2. Deleted: items for processes that end by themselves. 3. Simplified: one line per project and not one per process. 4. Accelerated: nothing. 5. Automated last: nothing; no session or receiver is restarted by this task.

- A process is reported only when it was started before the newer version was installed, and at least 10 minutes ago. A command that runs for seconds is never reported.
- A process is compared with the version installed for its own project: the project or local install whose path holds the process's board, else the user install. When no install can be found, the line says so and gives no restart advice.
- The plugin cache item says for each version whether it is installed, in use (with the project) or removable.
- The items of one project are one line, which starts with the project folder and then gives the count, the versions and the command.
- An item about an old process or about plugin cache versions is information (`needsAction: false`, AISDLC-1969): it waits on the board and goes with the next notice that needs action, and `orient` still shows it. The other disk growth items (sizes) still need action.
- A process of another project is reported on that project's board when it has one. Otherwise the line says that the process belongs to another project.

## Acceptance Criteria

- [x] #1 A process started 30 seconds ago on an older version gives no item (test).
- [x] #2 A process that has run for a day on an older version gives an item (test).
- [x] #3 Three old processes of one project give one item, and the project folder is in the first 80 characters (test).
- [x] #4 A process of another project does not appear as an item of this board without the words that say so (test).
- [x] #5 A process on 0.57.0 whose project uses the 0.57.0 user install gives no item, while another project has 0.58.0 (test).
- [x] #6 A process on 0.57.0 whose project has 0.58.0 installed gives an item that names 0.58.0 (test).
- [x] #7 The plugin cache item marks an installed, an in-use and a removable version (test).
- [x] #8 A report whose only new items are old processes or plugin cache versions sends the planner no message, and the items are kept on the board (test).
- [x] #9 A report with such an item and a crossed disk size, or a gap of another row, still sends one message (test).
- [x] #10 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- Found by the planner while acting on watchdog report 1798525027256-rnu6q9.
- Related: AISDLC-1646 added the disk growth report. AISDLC-1969 added the information class.
- Knowledge store: no entry found for this subject.

## Final Summary

## Summary

Fixed the round 1 finding: a project or local plugin install now applies only to a board of exactly that project folder, otherwise the user install is used. This stops a stale parent-folder install from hiding old processes in child repositories. A regression test covers it.

## Changes

- pipeline-cli/src/hierarchy/disk-report.ts
- pipeline-cli/src/hierarchy/disk-report.test.ts

## Design decisions

Commit 619d7aadd is local only; this was treated as a resumed round, so the orchestrator pushes it (no rebase or push done). cli-verify passed the build and the affected orchestrator and pipeline-cli tests. In the gate chain one test failed: 'vitest worker dies with its parent (SIGKILL)' in scripts/vitest-parent-death.test.mjs, which this change does not touch; it passed 5/5 when run alone. The gates that the failure skipped (rfc, dark-code, parity, git-env-hygiene, publishable, knowledge, runtime-deps) were then run one by one and passed, as did lint and format:check. Left uncommitted in the worktree, as neither is part of this fix: the status change to In Progress in the AISDLC-1891 task file, and the untracked .ai-sdlc/reviews/aisdlc-1891.jsonl.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (25840 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
