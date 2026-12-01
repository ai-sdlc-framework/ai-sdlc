---
id: AISDLC-1493
title: "context-surface enforces the profile maxInjectionsPerNTurns cap"
status: Done
priority: medium
labels:
  - pipeline-cli
  - knowledge
  - rfc-0053
dependencies: []
references:
  - ai-sdlc-plugin/hooks/lib/context-surface.js
  - ai-sdlc-plugin/hooks/lib/context-profiles.js
---

## Description

Reported by the ai-sdlc-enterprise planner. The planner profile defines `maxInjectionsPerNTurns: {n: 5, max: 3}` (`lib/context-profiles.js:49`), and RFC-0053 OQ-8 (resolved) names a per-N-turns cap. `lib/context-surface.js` never reads it, so the cap has no effect.

**Five-step review (requirements first).**
1. Question: the requirement comes from the resolved OQ-8: no more than `max` injections in any `n` consecutive turns.
2. Delete: no new config key. The existing one gets enforced.
3. Simplify: the hook keeps a small per-session counter of turns with an injection (in the existing session state under `.ai-sdlc/context/sessions/`). Before injecting, it checks the last `n` turns. Over the cap, it skips the injection and records the skip.
4. Accelerate: a skipped injection writes a ledger row with reason `rate-capped`, so the eval loop can see suppressed context.
5. Automate: enforced in the hook, every turn.

## Acceptance Criteria
- [x] #1 With `{n: 5, max: 3}`, a fourth injection within five turns is skipped. An injection is allowed again once a turn leaves the window. Tests cover both.
- [x] #2 A profile without the key is unlimited, as today.
- [x] #3 A skipped injection writes a ledger row with reason `rate-capped`.
- [x] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

context-surface now enforces the profile cap `maxInjectionsPerNTurns` (RFC-0053 OQ-8). A per-session turn-state file sits next to the session ledger. When there are already `max` injections in the last `n` turns, the hook skips the query and appends a ledger row with `reason: 'rate-capped'`. A profile without the key stays unlimited.

## Changes

- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1493/ai-sdlc-plugin/hooks/lib/context-surface.js
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1493/ai-sdlc-plugin/hooks/context-surface.test.mjs
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1493/backlog/tasks/AISDLC-1493 - context-surface enforces the profile maxInjectionsPerNTurns cap.md

## Design decisions

A turn is one surfacing opportunity: an enabled moment that has a non-empty key. Only turns that actually inject (non-empty hits) count against the cap. The state file is .ai-sdlc/context/sessions/&lt;session&gt;.turns.json, which is already gitignored. A capped turn skips the cli-context query, because query --session records loads. The skip row has no id or contentHash, so pipeline-cli readLedger ignores it. That keeps jit-report and the citation eval from counting it as an injection, but a TypeScript consumer has to read the raw JSONL to see rate-capped rows. The commit also carries the orchestrator's status claim (To Do to In Progress) on the task file, which was the only uncommitted change blocking the rebase. With max: 0 the skip row can create the ledger file before ensureLedger runs, so that file has no premark rows. No query ever runs under max: 0, so nothing depends on them.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
