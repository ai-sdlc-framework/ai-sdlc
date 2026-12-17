---
id: AISDLC-1653
title: 'fix(decisions): a decision-log sync that fails or skips its pull request says why in the dispatch log, and the next tick retries it'
status: To Do
assignee: []
created_date: '2026-12-16'
labels:
  - decisions
  - hierarchy
priority: medium
dependencies: [AISDLC-1647]
references:
  - pipeline-cli/src/decisions/remote-persist.ts
  - pipeline-cli/src/decisions/remote-persist.test.ts
  - pipeline-cli/src/hierarchy/webhook-health.ts
  - pipeline-cli/src/cli/hierarchy.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: decision events written by board code (webhook health, escalation chain, stuck-PR decisions) reach `main` only through `persistDecisionLog`, which pushes `ai-sdlc/decisions-sync` and opens a sync PR (AISDLC-546). On 2026-12-16 DEC-0519 (webhook health) wrote four events. Only the first (`decision-opened`, 09:35Z) reached the sync branch (commit `f4ef8fbd5`), no sync PR was opened for it, and the two `routing-changed` events (10:05Z, 14:05Z) and the `operator-answered` event (16:01Z) never left the parent checkout. The sync PR state file showed neither the 15-minute gap nor the 24-a-day ceiling was reached. Running the same `persistDecisionLog({ workDir })` by hand from the parent checkout at about 18:20Z pushed all four and opened #3712 at once, so the path works; why it did not run or did not finish at those times is unknown, because `persistDecisionLog` reports through `process.stderr` and nothing the dispatch tick keeps records it. The requirement stands: an event that never reaches `main` is lost on the next `git reset --hard origin/main`, and its number can be reissued. 2. Deleted: nothing. 3. Simplified: one log line per sync attempt that did not push, or pushed without a PR, in the tick log the planner already reads. 4. Accelerated: a pending sync is retried on the next tick instead of waiting for the next decision write. 5. Automated: the retry.

**Change.**

1. **Find the cause first.** Reproduce or trace why the 09:35Z run pushed without opening a PR and why the 10:05Z, 14:05Z and 16:01Z writes did not push (for example: the escalation chain never calls `persistDecisionLog`; the call runs in a cwd or env where `gh` or the fetch fails; the call is skipped under load). Name the cause in the PR body with evidence, and fix it.
2. **Say why.** Every `persistDecisionLog` call made by board code passes a `warn` that writes to `<board>/tick-log.jsonl` (an `upkeep` line, as `step-0-sweep` does), and a result with `persisted: false`, or `persisted: true` without a `prUrl` while no sync PR is open, is logged with its reason.
3. **Retry.** The dispatch tick (upkeep step) runs `persistDecisionLog` when the parent checkout holds decision event files not on `origin/main` and not on the sync branch, or the sync branch is ahead of `main` with no open sync PR. The existing gap and daily ceiling still apply.

## Acceptance Criteria

- [ ] #1 The PR body names why DEC-0519's later events did not sync on 2026-12-16, with evidence.
- [ ] #2 Tests: a sync that returns `persisted: false` writes one `upkeep` line with the reason; a push with no PR and none open writes one line too.
- [ ] #3 Tests: a tick with unsynced local event files calls `persistDecisionLog` once; with none, it does not.
- [ ] #4 The gap and daily ceiling tests pass unchanged.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "decision log sync"` checked on 2026-12-16; no entries cited.
- **Evidence.** DEC-0519 event files `.ai-sdlc/_decisions/events/2026-12-16T*__DEC-0519__*.json`; sync branch commit `f4ef8fbd5`; sync PR #3712 (opened by hand); `.git/decisions-sync-state.json` (`lastOpenedAt` 2026-12-15T23:04:31Z, count 3).
- **Records.** AISDLC-546 (sync branch), AISDLC-928, AISDLC-1135, AISDLC-1343 (escalation chain), AISDLC-1469.
- **Operator, 2026-12-16:** approved this title.
