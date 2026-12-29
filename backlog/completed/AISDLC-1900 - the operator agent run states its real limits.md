---
id: AISDLC-1900
title: 'fix(desktop-app): the operator agent run states its real limits and pins its browser server'
status: Done
assignee: []
created_date: '2026-12-29'
labels:
  - desktop-app
  - security
dependencies: []
references:
  - desktop-app/README.md
  - desktop-app/scripts/seeded-app.mjs
  - desktop-app/scripts/typing-sandbox.mjs
  - desktop-app/e2e/seeded-app.e2e.test.ts
priority: high
dispatchable: true
---

## Description

**Problem.** AISDLC-1856 (PR #4427) landed with approved reviews and these open findings.

1. **The README claims a limit that does not hold.** It says the agent gets "a browser and no other tool, so that it cannot change code". The review found that the agent can attach the terminal in the app and press the tmux keys Ctrl-B, then c, which opens a shell with the rights of the user. The planner has not reproduced it.
2. **The browser server is not pinned.** The documented command runs `npx -y @playwright/mcp@latest`, so each run executes whatever version is newest.
3. **Signals are handled late.** Confirmed in `seeded-app.mjs`: `main()` installs the SIGINT and SIGTERM handlers only after `startSeededApp()` has returned. A stop during the start leaves the sandbox folder and its processes.
4. **The cleanup assertion is weak.** The end-to-end test does not prove that nothing is left after the stop.

## Context

`cli-context query "desktop app layout"` returned no knowledge entries. Related: AISDLC-1856. The run is started by hand and on no schedule.

## Fix

**Five-step review (requirements first).**
1. Requirement questioned: the agent needs a terminal it can type in, because that is an operator goal. It does not need a way to open a shell.
2. Deleted: the tmux key bindings on the private socket of the seeded app.
3. Simplified: the session runs only its stand-in program, and there is no allowlist of keys.
4. Accelerated: nothing.
5. Automated last: a test sends the keys.

Only the private tmux server of the seeded app changes. The default tmux server is never touched.

## Acceptance Criteria

- [x] AC-1: in the seeded app, Ctrl-B then c, and Ctrl-B then `:`, open no window, prompt or shell. A test sends the keys through the terminal of the app and checks the windows of the private server.
- [x] AC-2: when the stand-in program of the session ends, no shell takes its place (test).
- [x] AC-3: the README says what the agent can reach and claims no limit that no test covers.
- [x] AC-4: every `@playwright/mcp` command in the README names an exact version.
- [x] AC-5: SIGTERM during the start ends the process and leaves no sandbox folder, tmux server or control service (test).
- [x] AC-6: the test of a normal stop checks that the folder, the tmux server and the service port are gone.

## Final Summary

## Summary

The seeded app's private tmux server now has no prefix and no key bindings, and a stop during the start removes what was made. The README pins @playwright/mcp@0.0.88 and says the operator agent is not sandboxed. Draft PR #4434 is open.

## Changes

- desktop-app/README.md
- desktop-app/e2e/seeded-app.e2e.test.ts
- desktop-app/scripts/seeded-app.mjs
- desktop-app/scripts/typing-sandbox.mjs

## Design decisions

cli-verify passed build, the desktop-app tests (908) and the gate tests, then failed lint on a new helper .mjs file. I moved that helper inline into the e2e test, then re-ran lint, format:check and the seeded-app e2e file (11/11), all green; cli-verify itself was not re-run. All four e2e files (25 tests) passed before the helper was moved, and `tsc --noEmit` passed after. Against the old seeded-app.mjs and typing-sandbox.mjs, the five new tests fail; that run may have left seeded-app-* and /tmp/dat-* folders on this machine. The key lock is in typing-sandbox.mjs, so the typing checks and native:focus-check get it too. The documented agent command still allows every MCP tool, including browser_run_code_unsafe, which runs code with the user's rights; the README now says so. Adding `--disallowedTools mcp__playwright__browser_run_code_unsafe` would be a possible tightening, not made here. AC-4 has no automated test. The task file's status change to In Progress is still uncommitted in the worktree, and the pre-push task-move step reported AISDLC-1900 not found in backlog/tasks/, so check that finalize moves the file.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (908 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
