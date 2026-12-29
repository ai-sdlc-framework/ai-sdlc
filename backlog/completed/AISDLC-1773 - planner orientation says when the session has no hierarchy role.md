---
id: AISDLC-1773
title: 'feat(pipeline-cli): planner orientation says when the session has no hierarchy role'
status: Done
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

- [x] #1 The line appears for a missing variable, for another role, and for a missing roster entry, and names the cause (tests).
- [x] #2 A normal planner session prints no such line (test).
- [x] #3 The exit code does not change.
- [x] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Proposed earlier by the planner and never filed; the operator approved filing it in the planner session on 2026-12-25, after a check of the code on main.
- **Related.** AISDLC-791, `ai-sdlc-plugin/hooks/session-start.js` (prefers the roster role).

## Final Summary

## Summary

`cli-hierarchy orient --role planner` now prints a `no planner role:` line first when AI_SDLC_HIERARCHY_ROLE is missing or names another role, or the session has no planner entry in the roster. The line names each cause and says to start the planner with `cli-hierarchy up`; the exit code is unchanged.

## Changes

- pipeline-cli/src/hierarchy/orient.ts
- pipeline-cli/src/cli/hierarchy.ts
- pipeline-cli/src/hierarchy/orient.test.ts
- docs/operations/cli-hierarchy.md

## Design decisions

The PR is a draft. ai-sdlc-plugin/commands/planner.md is unchanged: its test caps it at 6796 bytes and it is already 6792, so the added note broke that test; the new line explains itself. cli-verify passed before the final rebase onto 6e243f320. After the rebase, `pnpm build` was rerun (the first push failed on a stale dogfood build) and the pre-push gates passed, with patch coverage at 100%; the full cli-verify was not rerun. The task file has an uncommitted status change to In Progress in the worktree (/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1773/backlog/tasks/) that was already there when I started; I left it out of the commit.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (740 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
