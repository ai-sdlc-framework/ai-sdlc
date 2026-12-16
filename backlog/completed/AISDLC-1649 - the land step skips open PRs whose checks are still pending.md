---
id: AISDLC-1649
title: "fix(hierarchy): the land step skips open PRs whose checks are still pending, so a tick stays under the host's 30-second run limit"
status: Done
assignee: []
created_date: '2026-12-16'
labels:
  - hierarchy
  - dispatch
priority: high
dependencies: []
references:
  - pipeline-cli/src/hierarchy/land-eligible.ts
  - pipeline-cli/src/hierarchy/land-eligible.test.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the dispatch hooks module runs `cli-hierarchy tick` through the host's `$.process.run`, which aborts any run still going after 30 s. On 2026-12-16 three ticks in a row (17:43 to 17:45 UTC) were aborted ("process run rejected: ai-sdlc: $.process.run(node) aborted: still running after 30000ms", escalation `TICK-1797443107417`, closed on recovery). `tick-log.jsonl` shows those ticks at 30.1 s and 30.2 s, with `landEligible` at 11 to 17 s against about 3 s normally. The land step called the merge gate once per open PR (#3702, #3704 to #3707), about 3 s each, sequentially; every call was refused (`mergeStateStatus` `BLOCKED` or `UNSTABLE`) because the PRs' checks were still running. The 15-minute refusal cache (`refusalStillValid`) does not help: its fingerprint (`prFingerprint`) hashes `statusCheckRollup`, which changes every time a check moves, so a PR with running CI is re-attempted every tick. Tick time therefore grows with the number of open PRs whose CI is running. The requirement stands: a PR whose checks are pending cannot land, so attempting it is wasted work. 2. Deleted: the merge-gate call for a PR whose `statusCheckRollup` (already fetched by the step's `gh pr list`) still has a check pending (queued, in progress, waiting or expected). 3. Simplified: no new call, cache or setting; the decision uses data the step already holds. 4. Accelerated: the step's time no longer grows with PRs that are mid-CI. 5. Automated: none.

Not a throttle against a dependency limit: nothing is spaced, capped or delayed. The step stops making calls whose answer is known to be a refusal. The host's 30 s limit is not changed.

**Change.** In `landEligiblePrs`, before the refusal-cache check, skip a PR whose `statusCheckRollup` contains any entry not yet complete (CheckRun `status` other than `COMPLETED`; StatusContext `state` `PENDING` or `EXPECTED`). Count the skipped PRs in the `LandReport` (for example `pendingChecks: number[]`) so the tick log can show them. A PR whose checks are all complete is handled exactly as today. A PR with an empty or missing rollup is handled as today.

## Acceptance Criteria

- [x] #1 `land-eligible.test.ts`: a PR with a CheckRun `IN_PROGRESS` or `QUEUED`, or a StatusContext `PENDING`, is not passed to `deps.land` and is listed in the report's pending set.
- [x] #2 A PR whose rollup is all complete (success or failure) is passed to `deps.land` as before; a PR with an empty or missing rollup is too.
- [x] #3 The armed-head, authority-hold and refusal-cache behaviour is unchanged (existing tests pass unmodified).
- [x] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "land eligible tick duration"` returned no entries on 2026-12-16.
- **Evidence.** `.ai-sdlc/dispatch/tick-log.jsonl` 2026-12-16 17:42:37Z (30192 ms, landEligible 16809) and 17:44:54Z (30082 ms, landEligible 14050); escalation `.ai-sdlc/dispatch/escalations/TICK-1797443107417.json`.
- **Records.** AISDLC-894 (tick lands eligible PRs), AISDLC-1189, AISDLC-1380 (fingerprint excludes webhook events), AISDLC-1479 and AISDLC-1577 (tick failure reporting), AISDLC-1644 (board backup taken off the tick).
- **Operator, 2026-12-16:** approved this title.

## Final Summary

## Summary

The land step now skips open PRs that have a check still pending and lists them in `LandReport.pendingChecks`, so tick time no longer grows with PRs that are mid-CI. Draft PR #3714 is open.

## Changes

- pipeline-cli/src/hierarchy/land-eligible.ts
- pipeline-cli/src/hierarchy/land-eligible.test.ts

## Design decisions

1. The skip applies in both merge and arm mode, as the task specifies. The task's premise that a pending PR would be refused holds only for merge mode. In arm mode, runMergeIfEligible does not evaluate checks, so repos with auto-merge now arm only after checks complete, and a check that never completes keeps that PR unarmed. If early arming should stay, limit the skip to `mode === 'merge'`. This is also stated in the PR body.
2. /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1649/backlog/tasks/AISDLC-1649 - the land step skips open PRs whose checks are still pending.md has an uncommitted status change (To Do to In Progress) that was already in the worktree. I did not stage it and left it for finalize.
3. The commit scope is pipeline-cli because commitlint rejects `hierarchy`. The Co-Authored-By line follows CLAUDE.md and the task template.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (cli-hierarchy send: no delivery path from this CLI to 'uds:/tmp/cc-socks/7550.sock' (live socket uds:/tmp/cc-socks/custom.sock): the harness publishes no soc...)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
