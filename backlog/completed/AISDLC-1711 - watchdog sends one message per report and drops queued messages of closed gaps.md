---
id: AISDLC-1711
title: 'The watchdog sends the planner one message per report, and a queued message is dropped when its gap closes'
status: Done
assignee: []
created_date: '2026-12-24'
labels:
  - hierarchy
  - bug
dependencies: []
references:
  - pipeline-cli/src/hierarchy/watchdog-notify.ts
  - pipeline-cli/src/hierarchy/message-request.ts
  - pipeline-cli/src/hierarchy/tick-failures.ts
  - docs/operations/cli-hierarchy.md
priority: high
dispatchable: true
---

## Description

**Gap.** On 2026-12-24 the watchdog first reported on two adopter boards with a long history. One had 107 open gaps, the other 625. It queued one message per gap for the planner: 481 request files were waiting on the second board. Each delivered message is a separate prompt for the planner model.

**Cause.**
- `deliverReports()` in `watchdog-notify.ts` calls `send` once per open pushed gap, with no batch and no cap. The repeat after 60 minutes is also per gap.
- `settleMessageRequests()` drops a request only when it has a `.delivered` or `.retried` marker. A request whose gap has closed is still delivered.
- Nothing calls `closeStaleTickFiles()` except the manual command `close-tick-files`. The two boards held 45 and 321 unanswered `TICK-*` files although their ticks succeed.
- Two boards also hold many files for one task (41 and 122), and old `CANARY-*` files. No command closes those.

**Effect.** After an update, a planner spends its turns and context on reports that are weeks old, and a current gap is hidden among them.

## Context

`cli-context query "parent upkeep untracked files refusal"` and a query on the CLI record returned no knowledge entries on this area. Prior work: AISDLC-1525 (delivery with a receipt), AISDLC-1551 (old escalation files as gaps) and AISDLC-1577 (`close-tick-files`).

## Fix

**Five-step review (requirements first).**
1. Requirement questioned: the planner must learn of every open gap, with a receipt. It stands. One message per gap is not required.
2. Deleted: the per-gap message, and queued messages whose gaps are closed.
3. Simplified: one message per report, with counts per row, the oldest items and the command that lists the rest.
4. Accelerated: one planner turn per report.
5. Automated: the tick closes stale TICK files when it succeeds.

## Acceptance Criteria

- [x] AC-1: a report with 600 open pushed gaps queues one message. It gives the count per row, names at most a fixed number of items, and names the command that lists all of them.
- [x] AC-2: one receipt confirms every gap that the message covered. A new gap is reported in the next run, and the 60-minute repeat is also one message.
- [x] AC-3: an undelivered watchdog message is dropped or replaced when all its gaps have closed, or when a newer report covers them. Messages from other senders are never dropped.
- [x] AC-4: a successful tick closes unanswered `TICK-*` files from before it, without the manual command.
- [x] AC-5: one documented command marks old `CANARY-*` files and duplicate files of one task answered, with a reason. It deletes nothing, keeps the newest file of a real task open, and has a dry run.
- [x] AC-6: tests cover each criterion; the test for AC-1 fails on the current code.

## Final Summary

## Summary

The watchdog now queues at most one planner message per run, covering the open gaps, and removes undelivered reports whose gaps have closed or that a newer report covers. A successful tick closes older TICK files, and a new `cli-hierarchy close-escalation-files [--dry-run]` command marks old canary and duplicate escalation files answered.

## Changes

- pipeline-cli/src/hierarchy/watchdog-notify.ts
- pipeline-cli/src/hierarchy/watchdog-notify.test.ts
- pipeline-cli/src/hierarchy/tick-failures.ts
- pipeline-cli/src/hierarchy/tick-failures.test.ts
- pipeline-cli/src/hierarchy/escalation-file.ts
- pipeline-cli/src/cli/hierarchy.ts
- pipeline-cli/src/cli/hierarchy.test.ts
- ai-sdlc-plugin/hooks/hierarchy/notices.ts
- ai-sdlc-plugin/mods/tests/hierarchy-notices.test.ts
- docs/operations/cli-hierarchy.md

## Design decisions

Draft PR. The first full `pnpm test` run had one failure, in the new close-escalation-files test (a test setup error). After the fix the full pipeline-cli suite passed (14311 passed, 21 skipped); the other packages passed in the first run. The pre-push patch coverage was 100% (190/190 lines). I did not run the new AC-1 test against the old code; the old code sends one message per gap, so its one-message assertion would fail there.

Judgment calls to check:
- A new-gap message covers only the new gaps and those whose earlier message is still undelivered. The 60-minute repeat covers every open gap.
- A CANARY file counts as old at 24 hours or more.
- The command that lists all gaps is `cli-hierarchy status --board-dir <path>`.

Not changed: the channel above the planner (`watchdog-channel.ts`) still sends one desktop notification per unconfirmed gap, so a large unreceipted report can still flood the desktop.

The task file `/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1711/backlog/tasks/AISDLC-1711 - watchdog sends one message per report and drops queued messages of closed gaps.md` has an uncommitted status change (To Do to In Progress) that I did not make. I left it unstaged and did not move it to `backlog/completed/`.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
