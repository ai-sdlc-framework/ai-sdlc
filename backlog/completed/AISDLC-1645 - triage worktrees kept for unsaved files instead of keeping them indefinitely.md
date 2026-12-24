---
id: AISDLC-1645
title: Triage worktrees kept for unsaved files instead of keeping them indefinitely
status: Done
priority: high
created_date: '2026-12-16 17:00'
updated_date: '2026-12-16 17:00'
assignee: []
labels:
  - hierarchy
  - worktrees
  - disk
dependencies:
  - AISDLC-1644
references:
  - pipeline-cli/src/steps/00-worktree-disposition.ts
  - pipeline-cli/src/steps/00-sweep.ts
  - pipeline-cli/src/cli/hierarchy.ts
drift_status: flagged
drift_checked: '2026-12-24'
drift_log:
  - date: '2026-12-24'
    type: post-complete-change
    detail: >-
      Referenced file pipeline-cli/src/steps/00-worktree-disposition.ts was
      modified after task was completed
    resolution: flagged
  - date: '2026-12-24'
    type: post-complete-change
    detail: >-
      Referenced file pipeline-cli/src/steps/00-sweep.ts was modified after task
      was completed
    resolution: flagged
  - date: '2026-12-24'
    type: post-complete-change
    detail: >-
      Referenced file pipeline-cli/src/cli/hierarchy.ts was modified after task
      was completed
    resolution: flagged
---

## Problem (process gap)

`00-worktree-disposition.ts` turns any removal decision except `remove-merged` into `keep-unsaved` when the worktree has uncommitted or untracked files, and the sweep "never deletes it by age or cap". Nothing then looks at it: no agent, no route, no report. Worktrees pile up indefinitely, each holding a full `node_modules` and build output (0.04 to 17 GB each).

Evidence, 2026-12-16 (`sweep-worktrees --dry-run` across five boards): 13 worktrees kept as `keep-unsaved`, some from September. In local-trades six were removed by hand (about 19.5 GB). Their "unsaved" files were almost all runtime residue that a correct `.gitignore` would hide: `.ai-sdlc/reviews/<id>.jsonl`, `.ai-sdlc/verdicts/`, `.ai-sdlc/artifacts/`, an untracked `prospects/outreach-app/node_modules` symlink. One (`lt-599-ask`) held real uncommitted code with no PR, which is exactly the case that needs a person or the planner, not silence. Four of those branches had PRs closed unmerged.

## Required behaviour

A mechanism, not a wait. Triggers (either):
1. the number of `keep-unsaved` worktrees on a board reaches a threshold (default 3, configurable), or
2. a task reaches `landed` (or its PR is closed) and its worktree still exists one sweep later because of unsaved files.

On trigger, dispatch an agent (an executor-class triage run, model pinned) that, per kept worktree:
- lists the unsaved files and classifies each: **runtime residue** (ai-sdlc state, build output, dependency dirs), **gitignore gap** (generated file the repo should ignore), or **real work** (source edits, new task files, migrations);
- residue only: archives the files (as `~/.ai-sdlc/worktree-residue/<repo>/<worktree>.tar.gz`) and removes the worktree; the branch is never deleted;
- gitignore gap: files one fix (task or PR) adding the missing ignore patterns, then treats the files as residue;
- real work: never deletes; routes to the planner with the file list, branch, PR state and age (and to the operator via `cli-decisions escalate` only when the planner cannot decide), and records the route so the same worktree is not re-reported every sweep.

The sweep output and `status` show the count of kept worktrees and the age of the oldest, so a backlog of kept worktrees is visible.

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 When a board's keep-unsaved count reaches the configured threshold, one triage run is dispatched (not one per sweep)
- [x] #2 A worktree whose task landed or whose PR closed, still present one sweep later because of unsaved files, triggers triage
- [x] #3 Residue-only worktrees are archived then removed with the branch kept; a test covers ai-sdlc runtime files, build output and dependency dirs
- [x] #4 A gitignore gap produces one filed fix naming the missing patterns, not one per worktree
- [x] #5 A worktree with real work is never removed; it is routed to the planner once with its file list, branch, PR state and age
- [x] #6 status and sweep-worktrees print the kept-worktree count and the oldest age per board
- [x] #7 The ai-sdlc runtime paths seen as residue (.ai-sdlc/reviews, verdicts, artifacts, transcripts) are ignored by the adopter .gitignore that init writes, so new worktrees stop producing them as untracked
<!-- AC:END -->

## Final Summary

## Summary

Fixed both round-1 findings. The generated .gitignore fix task now passes the real DoR check, unfiled patterns are saved and retried hourly, and a planner route record is dropped only when its worktree is gone or has changed branch.

## Changes

- pipeline-cli/src/hierarchy/worktree-triage.ts
- pipeline-cli/src/hierarchy/worktree-triage.test.ts
- docs/operations/cli-hierarchy.md

## Design decisions

Pushed to the existing draft PR #3713; dark-code check and pre-push patch coverage (100%) passed. A sample generated fix task also passed `cli-file task --check`; the real `--pr` filing was not run. New tests run the generated markdown through cli-dor-check, cover a sweep that omits a routed worktree, and cover retry of an unfiled fix after its worktrees are gone. Unfiled patterns are kept in `<board-dir>/worktree-triage/gitignore-pending.json`, and a pending fix can now dispatch a triage run by itself. Left uncommitted in the worktree: the task file's status change to In Progress and `.ai-sdlc/reviews/aisdlc-1645.jsonl`.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
