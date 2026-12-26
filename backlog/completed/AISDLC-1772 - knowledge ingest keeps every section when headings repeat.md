---
id: AISDLC-1772
title: 'fix(pipeline-cli): knowledge ingest keeps every section when headings repeat'
status: Done
assignee: []
created_date: '2026-12-25'
labels:
  - pipeline-cli
  - knowledge-store
  - bug
priority: medium
dependencies: []
references:
  - pipeline-cli/src/knowledge/ingest-sections.ts
  - pipeline-cli/src/knowledge/ingest-sections.test.ts
  - pipeline-cli/src/cli/context.ts
  - pipeline-cli/src/knowledge/knowledge-store.ts
  - docs/operations/knowledge-store.md
---

## Description

**Problem.** `ingest-sections.ts` names an entry from its source and heading, and its path from the heading alone. Two sections with the same heading therefore collide. From reading the code, not from a run:

- **Same document.** The second section replaces the first and is counted as updated, so knowledge is lost without a message.
- **Different documents.** The path is the same and the id differs, so the second one is rejected and the command exits 1.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: headings such as Context repeat in most documents, so unique headings cannot be required. 2. Deleted: nothing. 3. Simplified: path and id come from the same parts. 4. Accelerated: one ingest run is enough. 5. Automated: tests cover both collisions.

- **Reproduce first.** Write a failing test for each case and correct the description in the PR body when the behaviour differs.
- **Path.** It includes the source, so equal headings in two documents do not meet.
- **Repeats in one document.** The second and later equal headings get a stable number in reading order.
- **Existing entries.** An entry stored under the old path is updated where it is; a repeated ingest makes no second copy.

**Not in this task.** The repository part of decision and memory entry ids, and body-only edits: the planner settles that design first.

## Acceptance Criteria

- [x] #1 Two equal headings in one document give two entries with their own text (test).
- [x] #2 Equal headings in two documents are both stored and the command exits 0 (test).
- [x] #3 A second ingest of unchanged documents adds and changes nothing, also for entries stored under the old path (test).
- [x] #4 `docs/operations/knowledge-store.md` describes the naming.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Proposed earlier by the planner and never filed; the operator approved filing it in the planner session on 2026-12-25, after a check of the code on main.
- **Related.** AISDLC-1418, AISDLC-1496.

## Final Summary

## Summary

`cli-context ingest-sections` now keeps every section when headings repeat. Entry paths are `<trunk>/<id>.md`, repeats within one document are numbered, existing entries are found by id (including those under the old path), and unchanged ones are counted as `unchanged` without being rewritten.

## Changes

- pipeline-cli/src/knowledge/ingest-sections.ts
- pipeline-cli/src/knowledge/ingest-sections.test.ts
- pipeline-cli/src/cli/context.ts
- pipeline-cli/src/cli/context.test.ts
- docs/operations/knowledge-store.md

## Design decisions

The full build, test, lint and format:check run was made before the rebase onto current main (which added AISDLC-1769). After the rebase I ran only the build and the pre-push gates, which passed with 100% patch coverage. The three new CLI tests fail against the previous code. The task file in /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1772/backlog/tasks/ has an uncommitted status change (To Do to In Progress) that was there before my work; I left it out of the commit, so the PR does not move the task to backlog/completed/. Known limit: source paths that slugify alike (a-b.md and a/b.md) still share an entry id, as before; in one run the second is now rejected with a message, and in a later run it overwrites the first.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (607 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
