---
id: AISDLC-1493
title: "context-surface enforces the profile maxInjectionsPerNTurns cap"
status: In Progress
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
- [ ] #1 With `{n: 5, max: 3}`, a fourth injection within five turns is skipped. An injection is allowed again once a turn leaves the window. Tests cover both.
- [ ] #2 A profile without the key is unlimited, as today.
- [ ] #3 A skipped injection writes a ledger row with reason `rate-capped`.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
