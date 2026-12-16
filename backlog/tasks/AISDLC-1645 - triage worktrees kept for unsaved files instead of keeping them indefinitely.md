---
id: AISDLC-1645
title: Triage worktrees kept for unsaved files instead of keeping them indefinitely
status: To Do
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
- [ ] #1 When a board's keep-unsaved count reaches the configured threshold, one triage run is dispatched (not one per sweep)
- [ ] #2 A worktree whose task landed or whose PR closed, still present one sweep later because of unsaved files, triggers triage
- [ ] #3 Residue-only worktrees are archived then removed with the branch kept; a test covers ai-sdlc runtime files, build output and dependency dirs
- [ ] #4 A gitignore gap produces one filed fix naming the missing patterns, not one per worktree
- [ ] #5 A worktree with real work is never removed; it is routed to the planner once with its file list, branch, PR state and age
- [ ] #6 status and sweep-worktrees print the kept-worktree count and the oldest age per board
- [ ] #7 The ai-sdlc runtime paths seen as residue (.ai-sdlc/reviews, verdicts, artifacts, transcripts) are ignored by the adopter .gitignore that init writes, so new worktrees stop producing them as untracked
<!-- AC:END -->
