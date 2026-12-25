---
id: AISDLC-1724
title: 'fix(pipeline-cli): dispatch takes a planner brief only after it is confirmed'
status: Done
assignee: []
created_date: '2026-12-24'
labels:
  - pipeline-cli
  - hierarchy
priority: high
dependencies: []
references:
  - pipeline-cli/src/hierarchy/dispatch-loop.ts
  - pipeline-cli/src/hierarchy/brief.ts
  - pipeline-cli/src/hierarchy/auto-brief.ts
  - pipeline-cli/src/hierarchy/filing-enqueue.ts
  - ai-sdlc-plugin/commands/planner.md
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the planner hand-off promises that a draft can be edited before dispatch reads it, so the promise must hold. 2. Deleted: nothing. 3. Simplified: a draft lives outside the watched folder, so the loop needs no new state or marker. 4. Accelerated: nothing. 5. Automated: briefs written by `cli-file` stay automatic.

**Problem.** `cli-hierarchy brief` writes the draft into `<board>/briefs/`, and `ingestBriefs` queues every new file there on the next tick. Nothing checks that the planner confirmed it. GitHub issue #3637 reports a task queued about 17 seconds after the draft was written and claimed before the pull request number and branch could be added.

**Change.** `cli-hierarchy brief` without `--notify` writes to `<board>/briefs-draft/`, which the loop never reads. `brief ... --notify` on an existing draft validates the edited file, moves it into `<board>/briefs/` with an atomic rename, then sends the message; the move stands when the message fails. `brief ... --notify` with no draft generates and publishes in one step, as today. Briefs written by `cli-file` (`auto-brief.ts`, `filing-enqueue.ts`) keep going straight to `briefs/`. An explicit `--out` path keeps its meaning. Update the planner command and `docs/operations/cli-hierarchy.md`.

## Acceptance Criteria

- [x] #1 A tick between writing a draft and confirming it queues nothing and claims nothing.
- [x] #2 Confirming an edited draft keeps its tasks, pull request numbers, branch names and dependencies.
- [x] #3 Confirming twice, or a further tick after confirming, queues the work once.
- [x] #4 An invalid edited draft is refused with the parse error and stays in the draft folder.
- [x] #5 A brief written by `cli-file task --pr` is still taken without confirmation.
- [x] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Records.** GitHub issue #3637, AISDLC-930 (automatic briefs on filing).

## Final Summary

## Summary

All verifications now pass on the current branch head, so this round changed no code and added no commit. The `format:check` failure came from 34 decision evidence files this task never touched, and `b4456873e` (#4021), which the branch now contains, fixes them.

## Changes

- ai-sdlc-plugin/commands/planner.md
- docs/operations/cli-hierarchy.md
- pipeline-cli/src/cli/hierarchy.ts
- pipeline-cli/src/hierarchy/brief.test.ts
- pipeline-cli/src/hierarchy/brief.ts

## Design decisions

I re-ran build, lint, test and format:check on a97280189 and all exited 0. There was nothing to fix, so I added no commit. As instructed, I did not rebase, push or open a pull request. The local head a97280189 is a rebased copy that differs from the head of PR #4018 (dfc0530eb), so the orchestrator's push needs --force-with-lease. The task file /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1724/backlog/tasks/AISDLC-1724 - dispatch takes a planner brief only after it is confirmed.md still has an uncommitted status change (To Do to In Progress) that was there when this round started. I left it uncommitted.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
