---
id: AISDLC-1626
title: 'fix(hierarchy): reenter --note on a task that never ran requeues it without a resume block'
status: To Do
assignee: []
created_date: '2026-12-14'
labels:
  - hierarchy
  - dispatch
  - fix
priority: medium
dependencies: []
references:
  - pipeline-cli/src/hierarchy/reenter.ts
  - pipeline-cli/src/next-step/init.ts
dispatchable: true
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: `reenter <task-id> --note` is the sanctioned way for the planner to give a PR-less failed task a fresh round (AISDLC-1203). For a task that never ran it produces a manifest the pipeline refuses. Seen 2026-12-14: AISDLC-1568 failed with "dispatch.json has a resume block but branch ... exists neither locally nor on origin and no worktree exists (task never ran)". `reenter AISDLC-1568 --note-file ...` then wrote a new `resume` block with the same nonexistent `branch` (`reenter.ts`, task-note path via `resumeDone`), which the AISDLC-1015 check in `next-step/init.ts` refuses again in the same way. The planner had to run `cli-dispatch dequeue` and `enqueue` by hand. 2. Deleted: nothing in the init check changes; it is correct. 3. Simplified: in the task-note path, when the manifest's branch exists neither locally nor on origin and the task has no worktree, requeue the task fresh (no `resume` block, no `branch` carried over) and keep the note in the fresh manifest's note field, so the developer prompt still receives it; report `kind: 'task-note'` with `fresh: true`. 4. Accelerated: none. 5. Automated: none.

## Acceptance Criteria

- [ ] #1 Test: reenter --note on a failed task whose branch and worktree do not exist writes a queue manifest with no `resume` block, and the note reaches the developer prompt.
- [ ] #2 Test: reenter --note on a failed task whose branch exists keeps today's resume behaviour.
- [ ] #3 Test: the manifest from #1 passes the `next-step` init check (no "the task never ran" refusal).
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "reenter note resume block never ran"` returned no entries on 2026-12-14.
- **Evidence:** `.ai-sdlc/dispatch/failed/AISDLC-1568.verdict.json`; reenter output at 2026-12-14T22:07:51Z (kind task-note, resume block with branch `ai-sdlc/aisdlc-1568-in-app-notices-and-drill-down-from-a-failed-or-hel`, which has no ref on origin); manual fix by `cli-dispatch dequeue` and `enqueue` at about 22:10Z.
