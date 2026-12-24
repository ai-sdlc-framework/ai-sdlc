---
id: AISDLC-1651
title: >-
  fix(desktop-app): after attaching, the terminal takes clicks and typing
  without leaving the app, and the cursor is the normal pointer
status: To Do
assignee: []
created_date: '2026-12-16'
labels:
  - desktop-app
  - rfc-0066
priority: high
dependencies:
  - AISDLC-1648
references:
  - desktop-app/src/views/TerminalPane.tsx
  - desktop-app/src/views/TerminalPane.test.tsx
  - desktop-app/src/views/xterm-term.ts
  - desktop-app/src/App.tsx
  - desktop-app/src/keys/bindings.ts
drift_status: flagged
drift_checked: '2026-12-24'
drift_log:
  - date: '2026-12-24'
    type: dep-resolved
    detail: Dependency AISDLC-1648 has been completed
    resolution: flagged
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: on 2026-12-16 the operator reported "Every time I re-attach it my cursor changes to a <=> cursor then I'm unable to click into and type in the terminal window. I have to click outside of the app then back into the app to be able to type into the terminal pane." The requirement stands. The cause is not visible in the code: the only element with `cursor: col-resize` is `design/components/Splitter.tsx` (`Splitter.module.css:4`), used only in the Decisions view, which is unmounted while Sessions shows; no other `col-resize` or `ew-resize` exists in `desktop-app/src`. Leads, unconfirmed: `focusListRow()` in `App.tsx` (about lines 270 and 424) pulls focus to the list on view and key changes; the terminal calls `term.focus()` only once, in the `terminal.open` success handler (`TerminalPane.tsx` about line 100), while its host is `hidden` until state is `connecting` or `attached` (about line 232); a native window-edge resize cursor or xterm's helper layers after a re-mount. Clicking outside the window and back resetting it suggests stuck window-level pointer or focus state in the webview. 2. Deleted: whatever leaves the pointer or focus stuck, once found. 3. Simplified: the fix goes at the cause, not a workaround that re-focuses on a timer. 4. Accelerated: none. 5. Automated: a test that fails on the found cause.

**Change.** First reproduce it in the running app (`pnpm tauri:dev`): attach a session, switch views, re-attach; record the element under the pointer and `document.activeElement` (devtools) while the cursor shows `<=>`. Name the cause in the PR body with that evidence. Then fix it so, right after attach or re-attach, a click in the terminal area focuses the emulator and typing reaches the session, and the pointer over the terminal is the normal text cursor, with no need to leave the app. If the cause turns out to be in Tauri or WKWebView rather than the app, stop and report it with the evidence (`prUrl: null`, notes naming the cause) instead of working around it.

## Acceptance Criteria

- [ ] #1 The PR body names the cause, with the devtools evidence from the reproduction.
- [ ] #2 A test that fails before the fix and passes after it covers the found cause (for example focus stays in the emulator after attach and after a re-attach following a view change).
- [ ] #3 Manual check in the running app, written in the PR body: attach, switch views, re-attach five times; each time a click in the terminal and typing reach the session, and the pointer is not a resize cursor.
- [ ] #4 `pnpm dark-code:check` passes; `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "terminal attach persistent window"` returned no entries on 2026-12-16.
- **Operator, 2026-12-16:** the report quoted above; approved this title. Later the same day, after AISDLC-1648 landed: "the white border has landed but the focus still isn't working. I'm not able to click into the pane and start typing after I attach the tmux pane". So AISDLC-1648's click-to-refocus did not fix it; reproduce on main with 1648 in.
- **Records.** AISDLC-1648 (click refocuses the terminal, focus border), AISDLC-1632 (Splitter), AISDLC-1566, AISDLC-1630. Runs after AISDLC-1648 (landed) and before AISDLC-1650, which waits for this task because they change the same files; the operator asked for this one first.
