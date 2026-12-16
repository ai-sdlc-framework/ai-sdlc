---
id: AISDLC-1649
title: "fix(hierarchy): the land step skips open PRs whose checks are still pending, so a tick stays under the host's 30-second run limit"
status: In Progress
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

- [ ] #1 `land-eligible.test.ts`: a PR with a CheckRun `IN_PROGRESS` or `QUEUED`, or a StatusContext `PENDING`, is not passed to `deps.land` and is listed in the report's pending set.
- [ ] #2 A PR whose rollup is all complete (success or failure) is passed to `deps.land` as before; a PR with an empty or missing rollup is too.
- [ ] #3 The armed-head, authority-hold and refusal-cache behaviour is unchanged (existing tests pass unmodified).
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "land eligible tick duration"` returned no entries on 2026-12-16.
- **Evidence.** `.ai-sdlc/dispatch/tick-log.jsonl` 2026-12-16 17:42:37Z (30192 ms, landEligible 16809) and 17:44:54Z (30082 ms, landEligible 14050); escalation `.ai-sdlc/dispatch/escalations/TICK-1797443107417.json`.
- **Records.** AISDLC-894 (tick lands eligible PRs), AISDLC-1189, AISDLC-1380 (fingerprint excludes webhook events), AISDLC-1479 and AISDLC-1577 (tick failure reporting), AISDLC-1644 (board backup taken off the tick).
- **Operator, 2026-12-16:** approved this title.
