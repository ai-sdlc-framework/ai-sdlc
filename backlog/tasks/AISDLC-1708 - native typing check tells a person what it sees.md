---
id: AISDLC-1708
title: 'The native typing check shows typed text and tells "nobody attached" apart from "typing was lost"'
status: In Progress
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

- [ ] AC-1: typed text is visible in the terminal of the check, and a line the terminal echoes is not by itself counted as received (only the `got:` line is).
- [ ] AC-2: a step has no time limit; Return in the Terminal window ends it as SKIPPED.
- [ ] AC-3: when a step ends without its marker, the message says whether a terminal was attached to the session at any time in that step, read from the sandbox's own tmux server.
- [ ] AC-4: each step names the visible labels to click, in order (typing-check, Sessions, Attach, Pop out).
- [ ] AC-5: ending the check early (Ctrl-C or a closed Terminal window) stops the test app and removes the sandbox folder and its tmux server.
- [ ] AC-6: the message logic is a function with unit tests; the page-level end-to-end test still passes with the echo visible.
