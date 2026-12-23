---
id: AISDLC-1682
title: 'fix(hierarchy): while a notice to a session is undelivered, fold later notices into one pending message instead of filling the harness peer queue'
status: Done
assignee: []
created_date: '2026-12-22'
labels:
  - fix
  - hierarchy
priority: medium
dependencies: [AISDLC-1678]
references:
  - ai-sdlc-plugin/hooks/hierarchy/dispatch.ts
  - pipeline-cli/src/hierarchy/delivery.ts
  - pipeline-cli/src/hierarchy/message-request.ts
  - pipeline-cli/src/hierarchy/watchdog-notify.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the recipient must learn each distinct fact once; it does not need one message per tick. 2. Delete: repeats of the same state. 3. Simplify: hold notices on the board while one is unreceipted, then send one message; no queue service and no new timer beyond the tick. 4. Accelerate: a recipient that comes back reads one message. 5. Automate: tests of the fold.

**Precondition:** the DEC-0523 answer `coalesce` is recorded on `main`. If it is not, stop and return `prUrl: null` naming DEC-0523.

**Facts.** On 2026-12-17 the harness dropped 5 peer messages because a recipient's queue was full (DEC-0523; that the recipient was the planner is not confirmed). A message the harness accepted cannot be edited, so folding must happen before `send`. In `dispatch.ts`, `tellPlanner` (line 561) and `deliverMessageRequests` (line 443) send each item at once; `recordSend` keeps only the last send, and `delivery.ts` compares it with the recipient's `receipt-<name>.json`. Watchdog notices carry a `{id}` whose receipt is read per id (`watchdog-notify.ts` `hasReceipt`), so folding must still confirm each folded id. Unverified: whether the socket sender in `planner-notify.ts` (used by the tick CLI) fills the same queue.

Commands (`enqueue`, `rotate`, `reenter`) are not notices and are not folded.

## Context

- Knowledge store: `node pipeline-cli/bin/cli-context.mjs query "peer message queue coalesce notices"` returned no results on 2026-12-22.
- DEC-0523, AISDLC-1446 (message requests), AISDLC-1464 (receipts), AISDLC-1655 (repeat escalations folded). AISDLC-1678 changes `tellPlanner` and runs first.

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 While the last notice to a recipient has no receipt, further notices are kept on the board (they survive a module reload) and none is sent to that recipient; other recipients are unaffected (test).
- [x] #2 On receipt, the kept notices go out as one one-line message. Every distinct routed PR, escalation, digest veto and dispatch failure is in it; only identical lines, and older values of the same state (same watchdog row and item, blockers), are replaced by the newest (test).
- [x] #3 With no receipt for 60 minutes, or when the recipient session is replaced, the pending message is sent again, so a dropped message cannot hold notices forever; a refused send keeps them for the next tick (test).
- [x] #4 Watchdog and digest receipts still settle for each folded id (test).
- [x] #5 A recipient that receipts every message gets each notice at once, as today (test).
- [x] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
<!-- AC:END -->

## Final Summary

## Summary

While the last notice to a session has no receipt, the dispatch module now keeps later notices in `handoff/notices.json` and sends them as one line on receipt, after 60 minutes, or when the recipient session is replaced. Draft PR #3877 is open.

## Changes

- ai-sdlc-plugin/hooks/hierarchy/notices.ts
- ai-sdlc-plugin/hooks/hierarchy/dispatch.ts
- ai-sdlc-plugin/hooks/hierarchy/executor.ts
- ai-sdlc-plugin/mods/tests/hierarchy-notices.test.ts

## Design decisions

The full build, test, lint and format:check run passed before the commit and before the rebase onto a dev-dependency bump on main (#3816). After the rebase only the build and the plugin mods tests (238 passed) were re-run, plus the mods tests again after a one-line type fix.

The commit scope is `plugin` because commitlint rejects `hierarchy`. The DEC-0523 `coalesce` precondition is recorded on main.

Left uncommitted in the worktree: the status change to In Progress in the AISDLC-1682 task file, which I did not make. The task file is not moved to backlog/completed.

For reviewers:
(1) Replies to `reenter` requests count as notices and can be held.
(2) A recipient that never writes a receipt gets one accumulated message per hour.
(3) A held message request has no `.delivered` marker, so the watchdog's undelivered-request row can see it.
(4) Any receipt from dispatch dated after the send settles it, including the receipt of a later command.
(5) If the board cannot be read, the notice is sent at once.
(6) Not verified: whether the socket sender in `planner-notify.ts` fills the same harness queue. It is unchanged.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
