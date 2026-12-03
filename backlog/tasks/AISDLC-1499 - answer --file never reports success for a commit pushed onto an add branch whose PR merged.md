---
id: AISDLC-1499
title: "answer --file never reports success for a commit pushed onto an add branch whose PR merged"
status: In Progress
priority: high
labels:
  - pipeline-cli
  - decisions
  - bug
dependencies: []
references:
  - pipeline-cli/src/cli/file.ts
  - pipeline-cli/src/cli/decisions.ts
---

## Description

Reported by the ai-sdlc-enterprise planner (pipeline-cli 0.49.0, 2026-12-03 ~18:59Z). `add DEC-0097 --file --pr` opened #314, and auto-merge squash-merged it within about a minute. `answer DEC-0097 a --file --pr` then pushed commit 7debc8e onto `ai-sdlc/file-dec-0097-add-1858`. No PR was opened, the answer event never reached main, and the command printed "decision answered".

On main (unchanged in v0.50.0), the AISDLC-1388 append path does check for an OPEN add PR. `openAddFiling` runs `gh pr list --state open` (`file.ts:859-867`). The gap is the time between that check and the push. `publish` pushes onto the branch (`file.ts:313-315`) and returns the add PR's URL as the answer's PR (`file.ts:331-334`), and nothing checks the PR state again. If the PR merges in between, the branch is deleted on merge, and the push simply recreates it. The answer is stranded and success is reported. Auto-merge makes this window about a minute.

**Five-step review (requirements first).**
1. Question: the requirement is "`answer --file --pr` reports success only when an open PR carries the answer commit".
2. Delete: no retry loop and no wait for merge.
3. Simplify: after the fast-forward push onto the add branch, check the add PR again. If it is no longer OPEN, delete the recreated remote branch and file the answer as a fresh `file-dec-NNNN-answer-hhmm` PR off origin/main, the same as when no add filing is found. The fresh base then holds the merged opened event.
4. Accelerate: none.
5. Automate: the CLI does it in the same call. No operator step.

## Acceptance Criteria
- [ ] #1 When the add PR is OPEN before the push and MERGED after it, `answer --file --pr` opens a fresh answer PR off origin/main that carries the answer event. It deletes the branch the push recreated, and prints the new PR URL. A test with a fake `gh`/`git` covers this.
- [ ] #2 When the add PR stays OPEN, the existing append behaviour and output are unchanged. A test covers it.
- [ ] #3 The command never prints "decision answered" unless an open PR, or main, carries the answer event.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
