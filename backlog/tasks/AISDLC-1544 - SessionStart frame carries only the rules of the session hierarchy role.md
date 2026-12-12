---
id: AISDLC-1544
title: "SessionStart frame carries only the rules of the session's hierarchy role"
status: In Progress
priority: medium
labels:
  - fix
  - plugin
  - hooks
dependencies: []
references:
  - ai-sdlc-plugin/hooks/session-start.js
  - ai-sdlc-plugin/hooks/lib/fixed-prefix.js
---

## Description

The SessionStart hook (`ai-sdlc-plugin/hooks/session-start.js`, frame built in `ai-sdlc-plugin/hooks/lib/fixed-prefix.js`) gives every session the same governance block, about 3k tokens. A planner session gets the developer goal ("Fix bugs and implement small features" / "Implement issue requirements with tests") and every executor git rule: force-push, worktree cwd, stash, destructive git, merge via `cli-merge-if-eligible`, pre-commit checks, executor questions, hook-spawned processes. Seen in this repository's planner on 2026-12-09 (frame showed `Role: planner (hierarchy); agent-role: coding-agent` and still listed all of them) and reported by the arcana-website planner (frame showed `Role: developer`).

**Fix.**

**Five-step review (requirements first).** 1. Requirement questioned: a session needs the rules it can break; a planner commits nothing in a worktree, so worktree, stash and pre-commit rules are noise there, while merge-path and close rules still apply. 2. Delete: drop the rules that do not apply to the role, rather than shortening their wording. 3. Simplify: one table mapping each rule id to the roles it applies to; the frame renders the rows for the detected role. 4. Accelerate: the planner's frame shrinks with no loss of a rule it can break. 5. Automate: a test renders the frame per role and pins the rule set.

- Detect the hierarchy role from `HIERARCHY_ROLE` (or the roster entry for the session name); fall back to today's full frame when no role is known.
- Planner and operator-dispatch frames name their role and goal and carry only the rules that apply (state the chosen set per role in the PR). Executor and developer frames keep today's rules.
- Rules rendered from `ai-sdlc-plugin/hooks/lib/prompt-rules.js` stay defined once there; the role filter selects, it does not restate.

## Acceptance Criteria

- [ ] #1 With `HIERARCHY_ROLE=planner`, the frame names the planner role and goal and omits the worktree-cwd, stash, destructive-git, pre-commit and executor-question rules (test).
- [ ] #2 With `HIERARCHY_ROLE=executor` or no role, the frame is unchanged from today (test).
- [ ] #3 The planner frame is at least 400 tokens (chars/4) smaller than the executor frame (test). Amended by DEC-0477 (the 1.5k target was unreachable).
- [ ] #4 Every rule is still defined once; the per-role selection lives in one table.

## Context

No knowledge entries matched. Source: request from arcana-website-planner 2026-12-09 (measured on plugin 0.51.0: planner starts at ~72k tokens, ~54k before its first command, +12.5k from Steps 1-3 orientation, +6k from a forced stale-handoff recall). The framework-owned share is about 15k; this is one of four tasks (AISDLC-1544..1547) that cut it.
