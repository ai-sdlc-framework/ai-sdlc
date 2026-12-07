---
id: AISDLC-1536
title: "SessionStart hook gives a planner session a one-line pointer to its handoff instead of its contents, shows the hierarchy role in the Frame, and holds its byte budget on the reload path"
status: To Do
priority: medium
labels:
  - ai-sdlc-plugin
  - hooks
  - hierarchy
  - context-budget
dependencies: []
references:
  - ai-sdlc-plugin/hooks/session-start.js
  - ai-sdlc-plugin/hooks/session-start.test.mjs
  - ai-sdlc-plugin/hooks/lib/hierarchy-role.js
  - ai-sdlc-plugin/hooks/lib/hierarchy-role.test.mjs
  - ai-sdlc-plugin/hooks/lib/fixed-prefix.js
  - ai-sdlc-plugin/commands/planner.md
---

## Description

After a clear, the SessionStart hook injects 11.6 KB in a planner session (arcana-website, plugin 0.50.0; 11.7 KB in this repo, 2026-12-07). The planner command then runs `handoff read --role planner` itself, so the Roster, Board, Open decisions, Pending asks and RESUME HERE arrive twice.

- On a clear or compact, `buildHierarchyRoleBlock` (`hierarchy-role.js:210-226`, built at `session-start.js:233-251`) appends `### Handoff (reloaded after <source>)` with up to `HANDOFF_MAX_CHARS = 4500` of condensed handoff, for every hierarchy role.
- The fixed prefix is capped at `PREFIX_MAX_BYTES = 10240` (`fixed-prefix.js:17`), but the measured output is above it: the budget tests (`session-start.test.mjs:732-747`) never run a reset source with a handoff.
- The Frame's `Role:` line is the first `role:` match in `.ai-sdlc/agent-role.yaml` (`session-start.js:299`, `extractField` at 620-627), so a planner session reads "Role: coding-agent" here and "Role: developer" in arcana-website. The hierarchy role is never used for the Frame.

**Fix.**

**Five-step review (requirements first).** 1. Requirement questioned: a cleared hierarchy session must regain its state without a tool call (AISDLC-1159). The planner's own command already runs `handoff read` as its first step, so for the planner the reload is a second copy; executors and dispatch keep it. 2. Deleted: the handoff contents in the planner's reload block. 3. Simplified: the planner gets one line naming the `handoff read --role planner` command and the handoff path. 4. Accelerated: a smaller first context for every planner clear. 5. Automated: a byte-budget test on the reload path.

- For roster role `planner`, the reload block carries the roster header and a single pointer line, never handoff contents. Other roles are unchanged.
- When the session is on the roster, the Frame shows its hierarchy role (for example `Role: planner (hierarchy); agent-role: coding-agent`); off the roster it is unchanged.
- The whole hook output, reload path included, stays within `PREFIX_MAX_BYTES`.

## Context

No knowledge entries matched (`cli-context query "handoff read output size planner context budget"`). Source: upstream report from the arcana-website planner, 2026-12-07; re-measured in this repo. Related, Done: AISDLC-1152 (fixed prefix and 10 KB budget), AISDLC-1159 (handoff carried over rotation), AISDLC-1067 (executor session-start cut). Sibling: AISDLC-1535 trims the `handoff read` view the other roles still reload.

## Acceptance Criteria
- [ ] #1 With source `clear` and roster role `planner`, the hook output contains the pointer line and no `### Handoff (reloaded` contents (test).
- [ ] #2 With source `clear` and roster role `executor` or `operator-dispatch`, the reload block is unchanged (test).
- [ ] #3 On the roster, the Frame names the hierarchy role; off the roster it prints the agent-role value as today (tests).
- [ ] #4 A test runs the hook with a reset source, a hierarchy role and a handoff of at least 30 KB, and fails when the output exceeds `PREFIX_MAX_BYTES`.
- [ ] #5 `ai-sdlc-plugin/commands/planner.md` still has the planner run `handoff read` after a clear (no instruction relies on the removed reload).
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
