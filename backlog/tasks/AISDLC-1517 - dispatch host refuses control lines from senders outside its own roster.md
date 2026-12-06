---
id: AISDLC-1517
title: "The dispatch host refuses reenter and other control lines from a sender outside its own roster"
status: To Do
priority: high
labels:
  - ai-sdlc-plugin
  - hierarchy
  - fix
dependencies: []
references:
  - ai-sdlc-plugin/hooks/hierarchy/dispatch.ts
---

## Description

On 2026-12-06 the ai-sdlc planner sent `reenter AISDLC-1406 --note-file <ai-sdlc board path>` and `reenter 3290 --executor-round` by SendMessage to the ai-sdlc dispatch session only (`uds:/tmp/cc-socks/29399.sock`). The ai-sdlc dispatch host handled them. The arcana-website dispatch host (`arcana-website-operator-dispatch`, `uds:/tmp/cc-socks/69880.sock`) also ran both lines against its own board and replied to the ai-sdlc planner: `reenter AISDLC-1406 failed: --note-file must be under the board directory ...` and `reenter 3290 failed: pull request #3290 could not be read from GitHub`. Both failed only by accident (path check, PR missing in that repo). A task id or PR number present on both boards would have been acted on by the wrong roster.

**Five-step review (requirements first).**
1. Question: the requirement is that a dispatch host acts only on control lines from its own roster's planner or operator (the "own roster only" rule). How the line reached the other host (transport, a shared inbox, the hooks module receiving every session message) does not change that requirement; find it, but the gate below is needed whatever the cause.
2. Delete: acting on a control line whose sender address is not on the host's own roster.
3. Simplify: before parsing a `reenter` (or any other control word), the host resolves the message's `from` address against its own roster file; a sender not on it is refused without running anything, and without replying into the other roster (one line to its own planner instead: "refused control line from <from> (not on roster)").
4. Accelerate: none.
5. Automate: test in the plugin's hierarchy module tests with a message from a foreign roster address (refused, nothing run) and from its own planner (runs).

## Context

No knowledge entries matched (`cli-context query "dispatch host foreign roster message reenter"`). Related: the planner rule "Own roster only" in the planner command; AISDLC-1513 (cross-roster scheduler plugin, which also relies on roster isolation).

## Acceptance Criteria
- [ ] #1 The cause of the cross-roster delivery is identified and stated in the PR body (or a follow-up named if it lies outside this repository).
- [ ] #2 A dispatch host refuses a control line whose sender is not on its own roster, runs nothing, and notifies its own planner once.
- [ ] #3 A control line from its own planner still runs (test).
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
