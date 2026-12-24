---
id: AISDLC-1708
title: 'The native typing check shows typed text and tells "nobody attached" apart from "typing was lost"'
status: Done
assignee: []
created_date: '2026-12-23'
labels:
  - desktop-app
  - testing
  - bug
dependencies: []
references:
  - desktop-app/scripts/native-focus-check.mjs
  - desktop-app/scripts/typing-sandbox.mjs
  - desktop-app/README.md
priority: low
dispatchable: true
---

## Description

**Gap.** The native typing check of AISDLC-1706 gave a wrong result in both runs on 2026-12-24.

1. Run 1: the session received the typed text, but `stty -echo` in `typing-sandbox.mjs` hid it, so the person at the keyboard saw nothing and reported a failure.
2. Run 2: steps 1 and 2 printed `FAIL: the marker did not reach the session` although no terminal had been attached yet. The steps are on a timer (2 minutes each), so they ran out while the person was still finding the screen.

In run 2 the pop-out then received the two lines typed in it. The reported focus problem was not reproduced.

## Context

`cli-context query "desktop terminal focus pop-out window"` returned no knowledge entry on 2026-12-23. Records: AISDLC-1706 (the check), DEC-0637 (run it).

## Fix

**Five-step review (requirements first).**
1. Requirement questioned: a person must be able to run the check without help and trust its result. It stands.
2. Deleted: `stty -echo`, and the per-step time limit.
3. Simplified: a step ends when its marker arrives or when the person presses Return in the Terminal window to skip it.
4. Accelerated: no wait for a timer after a step that cannot pass.
5. Automated: nothing new; the native part still needs a person.

## Acceptance Criteria

- [x] AC-1: typed text is visible in the terminal of the check, and a line the terminal echoes is not by itself counted as received (only the `got:` line is).
- [x] AC-2: a step has no time limit; Return in the Terminal window ends it as SKIPPED.
- [x] AC-3: when a step ends without its marker, the message says whether a terminal was attached to the session at any time in that step, read from the sandbox's own tmux server.
- [x] AC-4: each step names the visible labels to click, in order (typing-check, Sessions, Attach, Pop out).
- [x] AC-5: ending the check early (Ctrl-C or a closed Terminal window) stops the test app and removes the sandbox folder and its tmux server.
- [x] AC-6: the message logic is a function with unit tests; the page-level end-to-end test still passes with the echo visible.

## Final Summary

## Summary

The native typing check now shows what is typed and counts only the session's `got:` line. Steps have no time limit (Return skips), and a skipped step says whether a terminal was attached to the session during it. Draft PR #3950 is open.

## Changes

- desktop-app/README.md
- desktop-app/e2e/typing.e2e.test.ts
- desktop-app/scripts/focus-check-report.d.mts
- desktop-app/scripts/focus-check-report.mjs
- desktop-app/scripts/focus-check-report.test.ts
- desktop-app/scripts/native-focus-check.mjs
- desktop-app/scripts/typing-sandbox.d.mts
- desktop-app/scripts/typing-sandbox.mjs

## Design decisions

The check was not run with the real app, because it takes the keyboard focus and needs the operator's go. AC-5 and the skip path were tested in a pseudo-terminal against a stand-in app on a free port: after skipping all steps, Ctrl-C and closing the terminal, no sandbox folder, stand-in process or tmux server was left. `test:e2e` passed 7/7. The full verification ran before the final rebase, which only brought in commits from main. The task file in /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1708/backlog/tasks still has an uncommitted status change to In Progress, which I did not make or commit; finalize needs to move it to backlog/completed. The pre-push task-move step reported `AISDLC-1708 not found in backlog/tasks/` and moved nothing. The commit trailer follows CLAUDE.md and the task template (Opus 4.6).

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — skipped
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
