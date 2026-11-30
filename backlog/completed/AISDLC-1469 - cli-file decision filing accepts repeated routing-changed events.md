---
id: AISDLC-1469
title: "cli-file decision filing accepts repeated routing-changed events and scopes the duplicate check to the decision being filed"
status: Done
priority: high
labels:
  - pipeline-cli
  - decisions
  - bug
dependencies: []
references:
  - pipeline-cli/src/cli/file.ts
  - pipeline-cli/src/decisions/escalation-chain.ts
  - pipeline-cli/src/decisions/event-log.ts
  - docs/operations/cli-hierarchy.md
---

## Description

Reported by the ai-sdlc-enterprise planner (2026-11-28, upstream pipeline-cli checkout). At 22:22:58Z the timebox writer emitted a local event `DEC-0004 routing-changed` (design -> operator, "design timebox of 240 minutes lapsed unanswered", by framework). main already held one `DEC-0004 routing-changed` event (the earlier move into design). From then on every `cli-decisions add ... --file --pr` failed with `local log: duplicate (decisionId, type) pair DEC-0004 routing-changed`, blocking filing of an unrelated decision (DEC-0013) until the event file was moved aside by hand.

Cause, confirmed on main:
- `assertNoDuplicatePairs` (`pipeline-cli/src/cli/file.ts` ~180-196, key built by `pairCounts` ~166-174 as `decisionId|type`) refuses any pair seen more often locally than on origin/main (AISDLC-922 allowance). No event type is exempt. `fileDecision` (~863) runs it over the whole local log, so one decision's events block `add` for every decision. `appendEvents` (~329) runs the same check.
- The writer is correct: `promoteExpiredDecisions` (`pipeline-cli/src/decisions/escalation-chain.ts` ~434-480) moves a decision operational -> design -> operator, one `routing-changed` per lapsed tier, as `docs/operations/decision-authority.md` (~231) describes. It already guards against re-emitting the same move (remote `decisionId>toTier` keys, AISDLC-1343; latest-move check in `appendDecisionEvent`, AISDLC-1344). A decision crossing both tiers therefore has two `routing-changed` events by design; 81 decisions in this repo do, and pass only because main already holds both.
- The per-pair rule is stated only in `docs/operations/cli-hierarchy.md` (~3110); no RFC or decision record requires it for `routing-changed`.

**Five-step review (requirements first).**
1. Question: the requirement behind the duplicate refusal is "a corrupted or double-written log is not filed". It does not require one `routing-changed` per decision, which contradicts the escalation chain.
2. Delete: drop `routing-changed` from the per-(decisionId, type) uniqueness rule.
3. Simplify: key repeatable events on `(decisionId, type, fromTier, toTier)` instead (a true double write of the same move is still refused). Limit the fatal check to events of the decision being filed; a duplicate on another decision is a warning naming the file, not a refusal.
4. Accelerate: none.
5. Automate: tests below.

## Acceptance Criteria
- [x] #1 A local log holding two `routing-changed` events for one decision with different `(fromTier, toTier)` (one on main, one local) no longer refuses `cli-decisions add --file` or `appendEvents`; a vitest case reproduces the DEC-0004 shape (operational->design on main, design->operator local).
- [x] #2 Two `routing-changed` events with the same decision and the same `(fromTier, toTier)` beyond main's count are still refused (or deduplicated with a warning), covered by a test.
- [x] #3 A duplicate pair on decision X does not make filing decision Y fatal: it prints a warning naming the event file, and filing Y proceeds; covered by a test. Duplicates on the decision being filed keep today's refusal for non-repeatable types (e.g. a second `operator-answered`).
- [x] #4 `docs/operations/cli-hierarchy.md` (~3110) states the new rule (repeatable types, key, scope).
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

cli-file no longer refuses a decision log just because a decision has more than one routing-changed event. routing-changed is now a repeatable type, and its duplicate key includes the move: (decisionId, type, fromTier, toTier). The fatal duplicate check in fileDecision and appendEvents now only covers the decision being filed. A duplicate on any other decision prints a warning naming its event file, and filing continues.

## Changes

- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1469/pipeline-cli/src/cli/file.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1469/pipeline-cli/src/cli/file.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1469/docs/operations/cli-hierarchy.md
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1469/backlog/tasks/AISDLC-1469 - cli-file decision filing accepts repeated routing-changed events.md

## Design decisions

Fix commit is 03ad51451. HEAD d0df91d12 is a separate commit that saves the task file's claim edit (To Do -> In Progress); that edit was already uncommitted in the worktree and blocked the rebase. The branch was already up to date with origin/main and was pushed as a new branch. fileRebase still calls appendEvents without a scope, because it only re-appends the branch's own additions; it does use the new pairKey. The fallback that prints the bare pair when an event has no usable ts (so no event file name can be built) has its own unit test.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (task class: no task file path; using uncategorized)
- `pnpm lint` — passed (clock-discipline: OK (240 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
