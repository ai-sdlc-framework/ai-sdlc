---
id: AISDLC-1773
title: 'feat(pipeline-cli): planner orientation says when the session has no hierarchy role'
status: In Progress
assignee: []
created_date: '2026-12-25'
labels:
  - pipeline-cli
  - hierarchy
priority: low
dependencies: []
references:
  - pipeline-cli/src/hierarchy/orient.ts
  - pipeline-cli/src/hierarchy/orient.test.ts
  - ai-sdlc-plugin/commands/planner.md
  - docs/operations/cli-hierarchy.md
---

## Description

**Problem.** A session started by hand can run `/ai-sdlc:planner` without `AI_SDLC_HIERARCHY_ROLE`. It then looks like a planner, but the role rules and the automatic answer of operator questions read that variable and do not apply. Nothing says so.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a session without the role is allowed, so this informs and does not refuse. 2. Deleted: nothing. 3. Simplified: one line in the existing output. 4. Accelerated: the operator sees it at the start. 5. Automated: `orient` checks it on every run.

- `orient --role planner` prints one line when the variable is missing or names another role, or when the roster has no planner entry for this session. The line says which of the two is missing and how to start the planner properly.

## Acceptance Criteria

- [ ] #1 The line appears for a missing variable, for another role, and for a missing roster entry, and names the cause (tests).
- [ ] #2 A normal planner session prints no such line (test).
- [ ] #3 The exit code does not change.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Proposed earlier by the planner and never filed; the operator approved filing it in the planner session on 2026-12-25, after a check of the code on main.
- **Related.** AISDLC-791, `ai-sdlc-plugin/hooks/session-start.js` (prefers the roster role).
