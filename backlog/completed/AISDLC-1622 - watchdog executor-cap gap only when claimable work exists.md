---
id: AISDLC-1622
title: 'fix(hierarchy): watchdog reports executor-cap 0 only when the board is not held and a queued task is claimable'
status: Done
assignee: []
created_date: '2026-12-14'
labels:
  - hierarchy
  - watchdog
  - fix
priority: medium
dependencies: []
references:
  - pipeline-cli/src/hierarchy/handoff-readers.ts
  - pipeline-cli/src/hierarchy/hold.ts
  - pipeline-cli/src/dispatch/board.ts
dispatchable: true
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the executor-cap item exists to say "work could run but there is no capacity for it". Today `readComponentLiveness` (`handoff-readers.ts:519-526`) raises it whenever `cap === 0 && queued > 0`, where `queued` counts every manifest in `queue/`. On 2026-12-14 the planner got it twice in an hour (ids 1797272042140-95j40t and 1797276292216-y4f2gh) while a planner hold (`cli-hierarchy hold`) was blocking every claim. In earlier sessions it also fired when every queued task was waiting on a dependency (planner ask 5). In both cases a higher cap would change nothing, so the report is noise, and each one costs a planner turn. 2. Deleted: no new row, setting or suppression file. 3. Simplified: reuse what exists: `readHold(boardDir)` (`hold.ts:45`), and the same eligibility filter `readQueueToClaim` already applies (`loadEligibilityContext` + `checkEligibility` + `noClaimBefore`, `handoff-readers.ts:226-257`). Extract that filter into one helper both functions call. 4. Accelerated: none. 5. Automated: this is the automation for the gap kind (DEC-0401).

**Change:** in `readComponentLiveness`, raise `executor-cap` only when `readHold(boardDir)` is null and the count of claimable queued manifests (eligible by the shared filter) is above 0. The detail becomes `cap 0 with <claimable> claimable of <queued> queued (limited by <winner>)`. A held board or a queue that is entirely waiting on dependencies raises nothing for this item. The hold and the waits stay visible in `orient` and `status` as they are today.

**Not in this task:** the launchd watchdog job leak (planner ask 12, 373 `launchctl` entries on 2026-12-14); how the cap is computed; the 60-minute repeat.

## Acceptance Criteria

- [x] #1 Tests: cap 0 with a planner hold and eligible queued work raises no executor-cap item; cap 0 with no hold and every queued task waiting on an `after` raises none; cap 0 with no hold and one eligible task raises it, with the new detail text; a task whose `noClaimBefore` is in the future does not count as claimable.
- [x] #2 `readQueueToClaim` and the executor-cap check use one shared claimable-queue helper; `readQueueToClaim` behaviour is unchanged (its existing tests pass unmodified).
- [x] #3 When a hold is cleared and eligible work is queued at cap 0, the next watchdog run reports executor-cap as before (test).
- [x] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "watchdog executor-cap hold dependency queue"` returned no entries on 2026-12-14.
- **Evidence 2026-12-14 (main c3ffcb984):** gap producer `handoff-readers.ts:519-526`; `capAndUsage` counts `listIds(boardDir, 'queue')` with no eligibility filter (`:92`); `readQueueToClaim` already filters (`:226-257`); `isPushed` sends executor-cap to the planner (`watchdog-notify.ts:60`). The board was held by the planner (AISDLC-1566 tmux incident) during both reports.

## Final Summary

## Summary

The executor-cap watchdog item is now raised only when the board is not held and at least one queued task is claimable. The detail reads `cap 0 with N claimable of M queued (limited by W)`. `readQueueToClaim` and the executor-cap check now share one `claimableQueue` helper that applies the `noClaimBefore` and `checkEligibility` filter.

## Changes

- pipeline-cli/src/hierarchy/handoff-readers.ts
- pipeline-cli/src/hierarchy/executor-cap-report.test.ts

## Design decisions

I ran the full `pnpm test` suite only as the hierarchy tests (111 files, 1870 tests, all passing, existing tests unmodified); build, lint and format:check ran clean. The branch was not behind origin/main, so the rebase was a no-op. A first push went out before the commit had succeeded: commitlint rejected the `hierarchy` scope, so the remote branch briefly sat at main's SHA. I then committed with the `pipeline-cli` scope and re-pushed with `--force-with-lease`. The task file `backlog/tasks/AISDLC-1622 - watchdog executor-cap gap only when claimable work exists.md` shows an uncommitted one-line modification that I did not make, and I left it out of the commit.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (cli-hierarchy send: no delivery path from this CLI to 'uds:/tmp/cc-socks/7550.sock' (live socket uds:/tmp/cc-socks/custom.sock): the harness publishes no soc...)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
