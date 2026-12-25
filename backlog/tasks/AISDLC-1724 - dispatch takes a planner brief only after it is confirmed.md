---
id: AISDLC-1724
title: 'fix(pipeline-cli): dispatch takes a planner brief only after it is confirmed'
status: In Progress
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

- [ ] #1 A tick between writing a draft and confirming it queues nothing and claims nothing.
- [ ] #2 Confirming an edited draft keeps its tasks, pull request numbers, branch names and dependencies.
- [ ] #3 Confirming twice, or a further tick after confirming, queues the work once.
- [ ] #4 An invalid edited draft is refused with the parse error and stays in the draft folder.
- [ ] #5 A brief written by `cli-file task --pr` is still taken without confirmation.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Records.** GitHub issue #3637, AISDLC-930 (automatic briefs on filing).
