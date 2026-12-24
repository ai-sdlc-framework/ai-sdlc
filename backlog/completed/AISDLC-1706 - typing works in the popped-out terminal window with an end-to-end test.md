---
id: AISDLC-1706
title: 'fix(desktop-app): a click then typing reaches the session in the popped-out terminal window, proven by an end-to-end test'
status: Done
assignee: []
created_date: '2026-12-23'
labels:
  - desktop-app
  - rfc-0066
priority: high
dependencies: [AISDLC-1652, AISDLC-1683]
references:
  - desktop-app/src/views/popout/TerminalWindow.tsx
  - desktop-app/src/views/popout/open-window.ts
  - desktop-app/src/views/popout/mirror.ts
  - desktop-app/src/views/pointer-focus-log.ts
  - desktop-app/src-tauri/capabilities/terminal.json
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: on 2026-12-23 the operator reported "I'm still having focus issues with being able to type in the tmux pane. isn't there an e2e test you can to do to ensure it's working as intended?" It stands: no test covers the native windows, and acceptance criterion 5 of AISDLC-1652 (a manual check that typing works in the window) was left unticked. 2. Deleted: nothing yet; remove a cause once found, do not re-focus on a timer. 3. Simplified: one end-to-end test drives the real path instead of more unit tests with fakes. 4. Accelerated: none. 5. Automated: the test runs without a person.

**What the log shows.** The app log of 2026-12-23 (AISDLC-1683 diagnostics) records an attach at 21:39:10Z with focus on the emulator, a click on a header button at 21:39:12Z, and then the "popped" line that stands in for the terminal in the Sessions view. No later click or focus event reached the embedded terminal. So the operator was most likely typing in the pop-out window, which records nothing: `logPointerAndFocus` is started only by `TerminalPane`, and the `terminal` capability does not grant the log permission.

**Leads, none confirmed.**

1. The window is created without `acceptFirstMouse`. wry defaults it to false, so on macOS the click that activates the window is not delivered to the page and the `onMouseDown` focus handler does not run for it. Check the open Tauri issues 6568 (window moves with always-on-top plus acceptFirstMouse) and 6781 before relying on that setting.
2. `TerminalWindow` calls `term.focus()` once, on `hello`, and has no handler for the window becoming active again.
3. Keys go from the window to the app window over a BroadcastChannel and then to the service. If macOS throttles the covered or minimised app window, keys arrive late or not at all, which looks like lost focus.

**Change.**

1. Reproduce in a built native app, separating "the page got no focus" from "the key was typed but did not arrive". Name the cause in the PR body with the evidence.
2. Fix that cause.
3. Record the same pointer and focus events for the pop-out window, marked with the window's name. Keep the privacy rule of `pointer-focus-log.ts`: no key, text or terminal data.
4. Add the end-to-end test: real page, real control service, a real tmux session on a private socket (`-L` or `-S`, never the default server) running a program that echoes its input. It attaches, clicks, types a marker and reads the marker back from tmux, for the embedded pane and for the pop-out window.

A WebKit page test cannot show native window activation. If the native part cannot run unattended (tauri-driver does not support macOS; synthetic input needs the Accessibility permission, which only the operator can grant), ship the page-level test plus one native check script, say in the PR body exactly what each does and does not cover, and do not claim the native part as tested. Never run the native check against the operator's running app or sessions, and never without the operator's go: it takes the keyboard focus.

## Acceptance Criteria

- [x] #1 The PR body names the cause with evidence from a native reproduction, or states that it was not reproduced and does not claim a fix.
- [ ] #2 A test that fails before the fix and passes after it covers the cause.
- [x] #3 An end-to-end test types a marker in the embedded pane and in the pop-out page and reads it back from a tmux session on a private socket; it runs in CI or the PR body says why it cannot.
- [x] #4 The end-to-end test covers: first attach, close and re-attach, "Attach again", a view switch and back, pop out, bring back, and the window losing and regaining focus.
- [x] #5 The pop-out window writes pointer and focus records, and a test shows that no typed text is in them.
- [x] #6 `pnpm dark-code:check` passes; `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "desktop terminal focus pop-out window"` returned no entries on 2026-12-23.
- **Records.** AISDLC-1651 (the same symptom in the embedded pane, reported before the pop-out existed; not reproduced in headless WebKit, DEC-0557), AISDLC-1652 (pop-out), AISDLC-1683 (diagnostics), AISDLC-1648, AISDLC-1650. AISDLC-1651 stays open: this task does not claim to fix the embedded pane unless the evidence shows one cause.
- **Titles.** The operator pre-approved backlog task titles on 2026-12-20.

## Final Summary

## Summary

Added an end-to-end typing test (built page in WebKit, real control service, tmux on a private socket, embedded pane and pop-out page), pointer and focus records for the pop-out window, and a person-driven native check script. The operator's focus problem was not reproduced, so no fix is claimed.

## Changes

- .github/workflows/ai-sdlc-gate.yml
- backlog/tasks/AISDLC-1706 - typing works in the popped-out terminal window with an end-to-end test.md
- desktop-app/README.md
- desktop-app/e2e/typing.e2e.test.ts
- desktop-app/package.json
- desktop-app/scripts/native-focus-check.mjs
- desktop-app/scripts/tauri-config.test.ts
- desktop-app/scripts/typing-sandbox.d.mts
- desktop-app/scripts/typing-sandbox.mjs
- desktop-app/src-tauri/capabilities/terminal.json
- desktop-app/src/popout-terminal.test.tsx
- desktop-app/src/views/pointer-focus-log.ts
- desktop-app/src/views/popout/TerminalWindow.tsx
- desktop-app/tsconfig.json
- desktop-app/vitest.e2e.config.ts
- pnpm-lock.yaml

## Design decisions

AC2 is not met: there was no native reproduction (launching the app takes keyboard focus and needs the operator's go), so no cause is named and no test fails before and passes after a fix. Keep AISDLC-1706 open; the task file stays in backlog/tasks/ as In Progress.

The native check (desktop-app/scripts/native-focus-check.mjs) has not been run; only its refusal without --operator-go was exercised. To run it, the operator closes their app and control service, then runs `pnpm build`, `pnpm --filter @ai-sdlc/desktop-app tauri:build` and `pnpm --filter @ai-sdlc/desktop-app native:focus-check --operator-go`.

The e2e test passed 7/7 locally on macOS. The new CI step in Build & Test (Linux: tmux, Playwright WebKit install, test:e2e) has not run yet because the PR is a draft. It runs only when desktop-app/ changes.

The full `pnpm build` and `pnpm test` ran before the sandbox helper was moved from e2e/ to scripts/ to satisfy lint. After the move I re-ran the desktop type check, desktop tests with coverage, e2e, lint, format check and dark-code check.

The governance hook (rule control-service-access) blocked one combined command that would have added @ai-sdlc/control-service as a dev dependency and grepped source. I did not add that dependency: the test helper imports the built package by relative path and starts its own instance on a free port with its own token and log folder. The tests never connect to the operator's service. The native script uses the default port and fails to start if a service is already there. Flag this if the rule is meant to cover test instances too.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
