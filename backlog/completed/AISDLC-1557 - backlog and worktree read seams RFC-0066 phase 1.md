---
id: AISDLC-1557
title: 'backlog and worktree read seams (RFC-0066 phase 1)'
status: Done
assignee: []
created_date: '2026-12-13'
labels:
  - rfc-0066
  - phase-1
  - pipeline-cli
dependencies: []
references:
  - spec/rfcs/RFC-0066-local-control-service-and-desktop-app.md
  - pipeline-cli/src/tui/sources/backlog-walker.ts
  - pipeline-cli/src/labels/task-file.ts
  - pipeline-cli/src/steps/00-sweep.ts
  - pipeline-cli/src/hierarchy/status.ts
  - pipeline-cli/package.json
priority: medium
---

## Description

Two read seams of RFC-0066 section "1. Library seams" have no reusable function today.

- **Backlog.** The task reader (`readBacklogTasks`, `parseTaskFrontmatter`) lives inside the terminal UI, in `pipeline-cli/src/tui/sources/backlog-walker.ts`. The terminal UI is to be deleted (OQ-6), so the reader has to move out first.
- **Worktrees.** `worktreeStatus` (`hierarchy/status.ts`) returns counts only; `registeredWorktrees` in `steps/00-sweep.ts` is private; there is no function that returns a diff summary or the diff of one file.

**Scope.**

- **`./backlog`** (new): move the task reader to `pipeline-cli/src/backlog/` and export a paged task list by state (open, completed) and a task show call. The terminal UI imports it from the new place until it is deleted.
- **`./worktrees`** (new): a list of worktrees with branch, task id and PR (PR from what the scheduler already keeps; never a `gh` call from this read); a diff summary of one worktree against its merge base (files with added and removed line counts); the diff of one file. All three run `git` read-only with a fixed argument list; the worktree is named by an entry of the list, never by a path taken from the caller.
- Bounds: lists are paged; the diff summary has a maximum file count and reports how many it left out; a file diff has a byte bound and says when it is cut. A binary file returns a marker, not bytes.
- Every call takes the project root explicitly.

## Acceptance Criteria

- [x] #1 The task reader is under `pipeline-cli/src/backlog/`; nothing outside `pipeline-cli/src/tui/` imports from `tui/sources/backlog-walker` (grep in the PR body).
- [x] #2 `./backlog` exports list and show; list is paged by state with a limit enforced in code.
- [x] #3 `./worktrees` exports list, diff summary and file diff; tests run them against a temporary repository with two worktrees.
- [x] #4 A test passes a path outside the project's registered worktrees to the diff calls and gets a refusal; no `git` process is started for it.
- [x] #5 The diff summary on a fixture above the file limit returns the limit and the count left out; a file diff above the byte bound is cut and marked; a binary file returns the marker.
- [x] #6 A test asserts that the worktree calls start no `gh` process and change no file (`git status` of the fixture is equal before and after).

## Context

- **Knowledge store.** `cli-context query` for "desktop app control service", "library seams hierarchy status", "tauri websocket terminal" and "dashboard terminal UI removal" returned no entries on 2026-12-13.
- **Source.** RFC-0066 (Signed Off, Engineering + Operator, 2026-12-13; #3467), section "1. Library seams"; OQ-6 for the move out of the terminal UI.
- **Decisions.** DEC-0483 (the terminal UI is deleted once the modules other code imports have moved out), confirmed in DEC-0493.
- **Plan.** One of the RFC-0066 implementation tasks AISDLC-1554 to AISDLC-1574, filed together on the operator's instruction of 2026-12-13 (sign off, then file).

## Final Summary

## Summary

Moved the backlog task reader out of the terminal UI into pipeline-cli/src/backlog/. Added `./backlog` (paged list by state, show) and `./worktrees` (list, bounded diff summary, bounded file diff) exports, with tests for all six ACs. The pnpm lint, format:check and build pass, and the full pipeline-cli vitest suite passes.

## Changes

- pipeline-cli/src/backlog/reader.ts
- pipeline-cli/src/backlog/index.ts
- pipeline-cli/src/backlog/index.test.ts
- pipeline-cli/src/worktrees/index.ts
- pipeline-cli/src/worktrees/index.test.ts
- pipeline-cli/src/tui/sources/backlog-walker.ts
- pipeline-cli/src/quality/metrics.ts
- pipeline-cli/src/quality/metrics.test.ts
- pipeline-cli/src/quality/decisions-writer.ts
- pipeline-cli/src/quality/decisions-writer.test.ts
- pipeline-cli/src/quality/tui-import-boundary.test.ts
- pipeline-cli/package.json
- backlog/tasks/AISDLC-1557 - backlog and worktree read seams RFC-0066 phase 1.md

## Design decisions

The worktree list and the registered-worktree check read .git/worktrees/* and the scheduler's landing records, so they start no process. The PR on each list entry comes from the landing records; gh is never called. The diff calls run git with fixed argument lists and GIT_OPTIONAL_LOCKS=0, and refuse a path that is not in the list before any git process starts. The task file status was changed to In Progress and is included in the commit. The final rebase and push ran after the last full test run. The rebase had no conflicts.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
