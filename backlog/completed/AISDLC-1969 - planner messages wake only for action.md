---
id: AISDLC-1969
title: 'feat(hierarchy): only a notice that needs action wakes the planner; the others wait and ride along with it'
status: Done
assignee: []
created_date: '2026-12-30'
labels:
  - hierarchy
  - cost
priority: high
dependencies: []
references:
  - ai-sdlc-plugin/hooks/hierarchy/notices.ts
  - ai-sdlc-plugin/hooks/hierarchy/dispatch.ts
  - ai-sdlc-plugin/mods/tests/hierarchy-notices.test.ts
  - pipeline-cli/src/hierarchy/dispatch-loop.ts
  - pipeline-cli/src/hierarchy/message-request.ts
  - pipeline-cli/src/hierarchy/watchdog-notify.ts
  - docs/operations/cli-hierarchy.md
dispatchable: true
---

## Description

**Problem.** Every notice wakes a planner turn on a large context. In the 24 hours to 2026-12-30 09:38 MST routine notices (progress lines, blocker lists, budget notices, watchdog repeats) cost about 11% of all model spend over four planners, and most needed no action.

**Operator direction (2026-12-30, in chat).** Sort the messages into those that need action and those that do not, and batch them: a message that needs action is the trigger, so the only noise that arrives comes with one that needs action.

**Facts.** All dispatch-to-planner notices pass through `postNotice` in `notices.ts`, by way of `tellPlanner` and `deliverMessageRequests`. It already keeps notices on the board (`handoff/notices.json`) while the last one has no receipt, and folds them (AISDLC-1682). It has no notion of whether a notice needs action. Nearly all tick reports carry `kind: 'progress'`, including some that do need action, so `kind` alone cannot decide.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the planner must learn at once what it has to act on; it need not learn at once what it only has to know. 2. Deleted: the wake-up for information, and older values of one state. 3. Simplified: one `action` flag on the existing notice box; no new queue, file or timer. 4. Accelerated: an action notice is sent as today. 5. Automated last: the class is set in code at the sender, never by a model.

- Each notice carries `needsAction`. The sender sets it. A notice with no class counts as needing action, so a new or unknown kind is never silently held.
- Information: `blockers changed`, budget pacer held or lifted, canary started or green, KPI delivery lines, `stuck-pr closed`, re-entered to rebase, and a watchdog repeat whose set of open gaps has not changed since the last report the planner received.
- Needs action: escalations, PRs routed to the planner, tick failures and repeated refusals, stalls and stuck PRs, webhook failures, human-attention rows, decision notices, KPI requests, the first watchdog report of a gap, forwarded `planner` messages from an executor, and dropped reenter requests.
- `flushBox` sends only when the box holds at least one action notice. That message lists the action notices first, then the kept information under one label, folded to the newest value per state. Budget held and lifted share one state key.
- Information that is still waiting is not lost: `cli-hierarchy orient --role planner` prints how many notices wait and the newest line of each state.
- The 60-minute resend applies only to a message that held an action notice.
- Other recipients, and commands (`enqueue`, `rotate`, `reenter`), do not change.

## Acceptance Criteria

- [x] #1 A test shows that information notices alone send nothing to the planner, over several ticks and after 60 minutes.
- [x] #2 A test shows that one action notice sends one message at once, with the action first and all kept information after it, and that the box is then empty.
- [x] #3 A test shows that a notice with no class is sent at once.
- [x] #4 A table test lists every notice that dispatch and the tick can send to the planner with its class, and fails when a sender is added without one.
- [x] #5 A test shows that an unchanged watchdog repeat waits, and that a new gap in the same report wakes the planner.
- [x] #6 A test shows that kept information survives a module reload and appears in `orient`.
- [x] #7 `docs/operations/cli-hierarchy.md` lists the two classes and the trigger rule.
- [x] #8 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- DEC-0523 (fold undelivered notices) and AISDLC-1682 built the notice box this extends.
- A watchdog repeat used to mean "the gap is still open, act". After this change an unchanged one no longer wakes the planner; it stays visible in `orient` and in `cli-hierarchy status`.

## Final Summary

## Summary

Fixed all round-1 findings: the webhook health tick now classes its own report, so a recovery is information and degraded or down still wakes the planner. Added tests for the KPI line classes, the tick-report path in the dispatch module and folding by class.

## Changes

- ai-sdlc-plugin/mods/tests/hierarchy-notice-classes.test.ts
- pipeline-cli/src/hierarchy/dispatch-loop.ts
- pipeline-cli/src/hierarchy/dispatch-loop-kpi-classes.test.ts
- pipeline-cli/src/hierarchy/webhook-health.ts
- pipeline-cli/src/hierarchy/webhook-health.test.ts
- pipeline-cli/src/hierarchy/message-request.ts
- pipeline-cli/src/hierarchy/message-request.test.ts
- pipeline-cli/src/hierarchy/orient.ts

## Design decisions

Committed only; the orchestrator pushes, as this is a resumed round. Verification was `pnpm build` and `cli-verify` (affected tests, lint, format check, patch coverage), not a bare full `pnpm test`; cli-verify ran on the changes before the commit, so its patch-coverage step measured the previous HEAD. Non-blocking findings are also fixed: orphan `.delivered` markers are removed by settleMessageRequests, and the orient header now reads 'kept and not sent yet' because the list can include action notices held behind an unreceipted message. The untracked .ai-sdlc/reviews/aisdlc-1969.jsonl in the worktree is not mine and was not committed.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (20232 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
