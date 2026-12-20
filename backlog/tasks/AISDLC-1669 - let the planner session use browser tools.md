---
id: AISDLC-1669
title: 'fix(hierarchy): let the planner session use browser tools (Claude in Chrome, Playwright)'
status: To Do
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
- [ ] #1 `.ai-sdlc/model-routing.yaml` `spec.launch.planner.disallowedTools` lists neither `mcp__claude-in-chrome__*` nor `mcp__playwright__*`.
- [ ] #2 After `cli-hierarchy restart ai-sdlc-planner`, the planner launch command does not contain either pattern.
<!-- AC:END -->
