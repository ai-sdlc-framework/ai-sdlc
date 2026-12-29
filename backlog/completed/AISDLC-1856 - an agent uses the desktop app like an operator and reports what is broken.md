---
id: AISDLC-1856
title: 'feat(desktop-app): an agent uses the app like an operator and reports what is broken'
status: Done
assignee: []
created_date: '2026-12-28'
labels:
  - desktop-app
  - testing
priority: medium
dependencies:
  - AISDLC-1854
references:
  - desktop-app/scripts/typing-sandbox.mjs
  - desktop-app/e2e/typing.e2e.test.ts
  - desktop-app/package.json
---

## Description

**Problem.** Fixed checks find only the faults that somebody thought of. The operator still finds the others by use, for example a border that cannot be dragged (AISDLC-1853).

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the need is that faults in use are found by an agent and not by the operator. It stands. 2. Deleted: a schedule, until runs show that it finds real faults. 3. Simplified: one command that starts the seeded app of AISDLC-1854, and one agent prompt. 4. Accelerated: the agent gets a list of operator goals, so it does not wander. 5. Automated last: a schedule is decided after the first two runs.

- Add a script that serves the built app against the seeded sandbox and prints a local address that a browser tool can open. It never connects to the real control service or to real sessions.
- Write the prompt with goals such as: answer a decision, read a full plan and go back, open a task from a plan, resize the panes, find a knowledge entry, attach to a session, and do the same with the keyboard only.
- The agent reports each fault with the view, the window size, the steps, a screenshot and what it expected. It reports only what it saw happen twice.
- The agent changes no code and files no task. The planner checks the report against open tasks and files the faults.
- Do two runs in this task and record them.

## Acceptance Criteria

- [x] #1 The script starts and stops the seeded app, and a test shows that it uses a private service and a private tmux socket.
- [x] #2 The prompt holds at least eight operator goals and the report format.
- [x] #3 The reports of two runs are in the PR body, with the number of real faults, false reports, time and tokens of each run.
- [x] #4 The PR body recommends a schedule or none, based on those numbers.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** The operator asked on 2026-12-28 for agents to find these faults by end-to-end testing.

## Final Summary

## Summary

Addressed the security finding: the seeded app now serves `/__core.js`, which holds the control-service token, only to requests marked `Sec-Fetch-Site: same-origin`. It also sends `Cross-Origin-Resource-Policy: same-origin` and `X-Frame-Options: DENY`, and a new e2e test checks that cross-site, same-site, direct and unmarked requests are refused.

## Changes

- desktop-app/scripts/seeded-app.mjs
- desktop-app/e2e/seeded-app.e2e.test.ts

## Design decisions

The fix is committed and pushed with a lease to the existing PR branch. `pnpm build`, the desktop-app e2e suite (20 passed) and cli-verify (build, affected tests, gates, lint, format) passed. The header check stops web pages, which is the reported attack. It does not stop another local process or user that sets the header itself with a tool such as curl; a random path segment would be needed for that. A browser that sends no Sec-Fetch headers is now refused. I did not repeat the two agent runs reported in the PR body after this change. The untracked `.ai-sdlc/reviews/aisdlc-1856.jsonl` in the worktree is not mine and was left uncommitted.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (908 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
