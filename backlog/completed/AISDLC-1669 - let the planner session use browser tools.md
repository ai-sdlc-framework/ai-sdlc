---
id: AISDLC-1669
title: 'fix(hierarchy): let the planner session use browser tools (Claude in Chrome, Playwright)'
status: Done
assignee: []
created_date: '2026-12-19'
labels:
  - hierarchy
priority: high
dependencies: []
references:
  - .ai-sdlc/model-routing.yaml
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: AISDLC-1151 (#2280) put `mcp__claude-in-chrome__*` and `mcp__playwright__*` in the planner launch profile's `disallowedTools` on the assumption that the planner never drives a browser. The operator directed on 2026-12-19 that the planner does browser work (for example the OpenSSF Best Practices registration, DEC-0509), so that assumption no longer holds. 2. Deleted: the two browser entries from the planner launch profile. 3. Simplified: nothing else changes. 4. Accelerated: none. 5. Automated: none.

**What happened.** `cli-hierarchy up`/`restart` launches the planner with `--disallowedTools=...,mcp__claude-in-chrome__*,mcp__playwright__*`, so the planner cannot use the Chrome extension even when it is connected. PR #3780 carries the change on branch `fix/planner-allow-chrome`, which names no task id, so no source kind can land it.

**Change.** In `.ai-sdlc/model-routing.yaml` `spec.launch.planner.disallowedTools`, remove `mcp__claude-in-chrome__*` and `mcp__playwright__*`, and update the comment above the launch block to say the planner keeps the browser tools. Executors and dispatch are unchanged.

## Context

- Operator direction in the planner session, 2026-12-19 and 2026-12-20. `cli-context query "planner launch profile disallowedTools browser"` returned no knowledge entries.

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 `.ai-sdlc/model-routing.yaml` `spec.launch.planner.disallowedTools` lists neither `mcp__claude-in-chrome__*` nor `mcp__playwright__*`.
- [ ] #2 After `cli-hierarchy restart ai-sdlc-planner`, the planner launch command does not contain either pattern.
<!-- AC:END -->

## Final Summary

## Summary

The planner launch profile in `.ai-sdlc/model-routing.yaml` no longer disallows `mcp__claude-in-chrome__*` or `mcp__playwright__*`, and the comment says the planner keeps the browser tools. The commit and PR #3783 already existed on this branch; I checked them, rebased onto origin/main, verified, and pushed the new head 9d4b5bb44.

## Changes

- .ai-sdlc/model-routing.yaml

## Design decisions

AC 2 is not yet met live. The routing table is read from the base ref, so the planner keeps blocking both patterns until this merges and `cli-hierarchy restart ai-sdlc-planner` is run. I rendered the planner launch flags from the branch's table (baseRef=HEAD) and neither pattern appears; I did not restart the planner.

PR #3783 was already open, not a draft, with squash auto-merge armed under the operator's account before my push, so I created no new PR and did not change its state. The push moved the head from 71e8e0c65 to 9d4b5bb44, so any review verdict tied to the old head may need to be redone.

PR #3780 (branch fix/planner-allow-chrome) carries the same change and is still open; I did not close it.

The task file is still in backlog/tasks/. The pre-push task-move step reported 'AISDLC-1669 not found in backlog/tasks/' and skipped it, although the file is there, so finalize may need to move it.

The existing commit's trailer is `Claude Opus 5.5`, not the one in the prompt's template; I did not amend it.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
