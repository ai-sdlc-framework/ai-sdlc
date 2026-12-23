---
id: AISDLC-1706
title: 'fix(desktop-app): a click then typing reaches the session in the popped-out terminal window, proven by an end-to-end test'
status: In Progress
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

- [ ] #1 The PR body names the cause with evidence from a native reproduction, or states that it was not reproduced and does not claim a fix.
- [ ] #2 A test that fails before the fix and passes after it covers the cause.
- [ ] #3 An end-to-end test types a marker in the embedded pane and in the pop-out page and reads it back from a tmux session on a private socket; it runs in CI or the PR body says why it cannot.
- [ ] #4 The end-to-end test covers: first attach, close and re-attach, "Attach again", a view switch and back, pop out, bring back, and the window losing and regaining focus.
- [ ] #5 The pop-out window writes pointer and focus records, and a test shows that no typed text is in them.
- [ ] #6 `pnpm dark-code:check` passes; `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "desktop terminal focus pop-out window"` returned no entries on 2026-12-23.
- **Records.** AISDLC-1651 (the same symptom in the embedded pane, reported before the pop-out existed; not reproduced in headless WebKit, DEC-0557), AISDLC-1652 (pop-out), AISDLC-1683 (diagnostics), AISDLC-1648, AISDLC-1650. AISDLC-1651 stays open: this task does not claim to fix the embedded pane unless the evidence shows one cause.
- **Titles.** The operator pre-approved backlog task titles on 2026-12-20.
