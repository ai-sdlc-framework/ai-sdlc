---
id: AISDLC-1595
title: 'Resolve a conflicted task PR in one push that carries its verdict, and start the round as soon as the PR conflicts'
status: In Progress
assignee: []
created_date: '2026-12-13'
labels:
  - fix
  - pipeline-cli
  - performance
dependencies:
  - AISDLC-1592
references:
  - pipeline-cli/src/hierarchy/reconcile.ts
  - pipeline-cli/src/hierarchy/reenter.ts
  - pipeline-cli/src/hierarchy/pr-state.ts
  - pipeline-cli/src/next-step/next-step.ts
  - pipeline-cli/src/next-step/ship.ts
  - pipeline-cli/src/next-step/verdict-ref-push.ts
  - pipeline-cli/src/steps/land-prep.ts
  - ai-sdlc-plugin/agents/ci-conflict-resolver.md
  - ai-sdlc-plugin/commands/resolve-conflicts.md
priority: high
---

## Description

**Fault (operator review 2026-12-13 of AISDLC-1564, PR #3532).**

- #3532 was green at 16:25:12Z. #3530 (AISDLC-1563) merged at 16:25:59Z and the PR went DIRTY.
- The rebase was pushed at 16:47:59Z (`2dbcd5712`), 22 minutes later, with no verdict record for the new head.
- The gate then ran 9 minutes and failed on "Review verdict", which could not pass.
- The executor then fixed the semantic fit ("fit the control views to the shared view api"), reviewed, and pushed again at 16:59:46Z (`796302e13`).

One CI run, about 9 runner minutes, was spent on a result known in advance. A review round ran on a head that was not the one that would land.

**Cause (verified on `main` 030c5335e).**

- **Pushes without a verdict.**
  - The ci-conflict-resolver agent lease-pushes the rebased head itself (`ai-sdlc-plugin/agents/ci-conflict-resolver.md`, Stage 7, about line 169) and never builds or pushes `refs/ai-sdlc/verdicts/<head>`.
  - `steps/land-prep.ts:66-136` (`cli-pr land-prep`) rebases and lease-pushes (113-125) with no verdict ref.
  - The BEHIND route, `gh pr update-branch --rebase` (`hierarchy/reenter.ts:344-347`), makes a new head on the server with no verdict ref.
  - Only the executor ship path pushes branch and verdict ref together, atomically (`next-step/ship.ts:546-560`, `leasePushOwnRebaseShip` 399-445).
- **Delay.**
  - `behind-or-dirty` (`hierarchy/pr-state.ts:230-231`) is seen only on a tick that reads GitHub (at most every 5 min), and only once GitHub stops reporting `UNKNOWN`.
  - `reconcile.ts:369-371` returns `none` for a task PR that is not delivered unless its executor is dead.
  - DIRTY then only queues a resume manifest (`reenter.ts:370-391`), which waits for an executor claim and a spawn slot. Conflict re-entry also needs the manifest not inflight (`reconcile.ts:1277-1281`).

**Fix.**

**Five-step review (requirements first).**

1. **Requirement questioned.** Pushing a resolved head without its verdict exists so CI starts early. That is a requirement only when the gate can pass; for a task PR whose required check is "Review verdict", it cannot. The requirement is "the head that reaches CI already carries its verdict, or carries one forward."
2. **Deleted.** The verdict-less lease push in the conflict paths for task PRs: the ci-conflict-resolver's own push, the land-prep push, and `update-branch --rebase` for a task PR whose patch changes on rebase.
3. **Simplified.** One path for a conflicted task PR: rebase locally, verify, run the review round only when the patch changed (the existing step 10.5 `preSignRebase` content-hash rule, `next-step.ts:758-800`), then ship through the existing atomic branch-plus-verdict push (`ship.ts`). A clean replay keeps its carried verdict (`ok-carried`) and needs no review.
4. **Accelerated.**
   - The round starts on the first tick that sees the PR DIRTY or BEHIND, including when the snapshot came from a webhook wake.
   - A task PR whose own executor is still alive and owns the claim is handed the conflict in-session rather than waiting for the claim to end.
   - The time from base move to round start is logged.
5. **Automated.** Recorded as a flow cause (`push-before-verdict`, AISDLC-1594) if it ever happens again.

**Required behaviour.**

- No push of a task PR head from a conflict path without, in the same atomic push, its verdict ref or a carry-forward that `checkHeadVerdict` accepts. Docs, decision and deps PRs keep their current lanes.
- A rebase whose patch is unchanged (clean replay) carries the verdict and pushes once; a rebase whose patch changed is reviewed before its one push.
- The ci-conflict-resolver agent no longer pushes a task PR; it hands the resolved worktree back to the ship step, or the agent prompt states the step it calls instead. `commands/resolve-conflicts.md` matches.
- The delay from the PR becoming DIRTY or BEHIND on the snapshot to the round starting is bounded by one tick plus executor start, and the PR body reports it on a replay of the #3532 timeline.
- No throttle, sleep or cap against a GitHub limit (dependency-limit rule).

## Context

Knowledge store: `cli-context query "rebase conflict push before review verdict"` returned no entries. Related: AISDLC-401 (CHANGELOG on rebase), AISDLC-460 / AISDLC-883 (conflict resolver surfaces), AISDLC-1454 (conflict re-entry), AISDLC-1170 (carry-forward), RFC-0061 (verdict records), AISDLC-1592 (resume verdict fetch), AISDLC-1594 (per-PR alarms), AISDLC-1596 (overlap-aware claim).

## Acceptance Criteria

- [ ] #1 A test shows a DIRTY task PR resolved and pushed in one atomic push that carries `refs/ai-sdlc/verdicts/<head>`, with no earlier push of the resolved head.
- [ ] #2 A test shows a clean-replay rebase carrying the verdict forward with no review round, and a changed-patch rebase running one review round before its single push.
- [ ] #3 A test shows the ci-conflict-resolver path and `cli-pr land-prep` no longer pushing a task PR head without its verdict; docs, decision and deps PRs unchanged.
- [ ] #4 A test shows the conflict round queued on the first tick that sees DIRTY for a task PR, including one with a live executor holding the claim.
- [ ] #5 The PR body reports the base-move-to-round-start delay on a replay of the #3532 timeline.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
