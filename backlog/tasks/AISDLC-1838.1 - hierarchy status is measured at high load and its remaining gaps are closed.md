---
id: AISDLC-1838.1
title: 'fix(hierarchy): hierarchy status is measured at high load and its remaining gaps are closed'
status: In Progress
assignee: []
created_date: '2026-12-28'
labels:
  - pipeline-cli
  - hierarchy
priority: medium
dependencies:
  - AISDLC-1838
references:
  - pipeline-cli/src/hierarchy/system-runner.ts
  - pipeline-cli/src/hierarchy/tmux.ts
  - pipeline-cli/src/hierarchy/gh-read-cache.ts
---

## Description

**Problem.** PR #4365 (AISDLC-1838) lands as a partial fix under DEC-0733. The median time of `cli-hierarchy status` fell from 6.53 s to 3.85 s, which is 41 percent and not the 50 percent that the task asked for. It was measured at a load of 16 to 30. The fault was seen at a load of 76, where the command took 33.3 s and passed the 30 second limit of the host.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the need is that the command ends inside 30 seconds on a loaded machine. The figure of one half stood in for that and is dropped here. 2. Deleted: the 50 percent target. 3. Simplified: measure first, and change code only for what the measurement shows. 4. Accelerated: the slowest read is known, the GitHub read of held PRs. 5. Automated last: nothing new.

- Run the version without the change of AISDLC-1838 and the version with it in pairs at a load of 70 or more, at least 7 pairs, and record both times and the number of tmux reads that timed out.
- When the new version has more timed-out reads, limit how many start at once. A timed-out read must not report a live session as `gone`.
- When a run passes 20 seconds, reduce the slowest remaining read. A held-PR list from a cache needs a new decision, because it can be 5 minutes old.
- Do this first: add the test that compares the status result with and without the parallel reads. DEC-0733 asked for it before landing, but #4365 merged without it, so nothing on main shows that the values are equal.

## Acceptance Criteria

- [ ] #1 The PR body holds the paired times and timeout counts at a load of 70 or more.
- [ ] #2 Every measured run of the landed version ends inside 30 seconds, or the PR body names the read that prevents it.
- [ ] #3 A test shows that a timed-out tmux read does not report a live session as `gone`.
- [ ] #4 A test compares every status field that a caller reads, with and without the parallel reads.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** DEC-0733, answered by the planner on 2026-12-28 (option `partial`).
