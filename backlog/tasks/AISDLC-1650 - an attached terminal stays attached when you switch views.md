---
id: AISDLC-1650
title: 'fix(desktop-app): an attached terminal stays attached when you switch views and come back'
status: In Progress
assignee: []
created_date: '2026-12-16'
labels:
  - desktop-app
  - rfc-0066
priority: high
dependencies: [AISDLC-1648]
references:
  - desktop-app/src/App.tsx
  - desktop-app/src/views/ControlViews.tsx
  - desktop-app/src/views/TerminalPane.tsx
  - desktop-app/src/views/TerminalPane.test.tsx
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: on 2026-12-16 the operator reported "When I change tabs and come back to the session tab the session I had attached is gone and I have to re-attach it", and asked for "a persistent terminal pane so I can quickly switch back and forth". Cause: `App.tsx:215-217` renders the current view as `<ProjectView key=...>`, so leaving the Sessions view unmounts `SessionsView` (`ControlViews.tsx`); the attached session is local state there (`useState` for `selected`, about line 151) and `TerminalPane` is rendered only while `selected` is set (about line 227). The `TerminalPane` effect cleanup calls `terminal.close` and `term.dispose()`, so the control service kills the pty and the tmux client detaches (the tmux session keeps running). The requirement stands. 2. Deleted: the close-on-view-change; `terminal.close` happens only when the operator closes the pane, picks another session, or the project changes. 3. Simplified: one attached-session holder above the view switch, no new service calls. 4. Accelerated: coming back to Sessions shows the live terminal immediately, with no re-attach. 5. Automated: none.

**Change.** Move the attached session (session name and the open terminal) above the view switch, in `App` or a small provider, scoped to the open project. Keep `TerminalPane` mounted while another view is shown (hidden, not unmounted), so its websocket subscription and xterm instance survive. Returning to Sessions shows the same terminal, with its scrollback, and re-fits it to the pane (`terminal.resize` with the current size). Switching project, pressing Close, or selecting another session still closes the terminal as today.

## Acceptance Criteria

- [ ] #1 Test: attach a session, switch to another view and back; `terminal.close` was not called, `terminal.open` was called once, and the same terminal is shown.
- [ ] #2 Test: Close, selecting another session, and switching project each still call `terminal.close` once.
- [ ] #3 Test: on returning to Sessions the terminal sends one `terminal.resize` with the pane's current size.
- [ ] #4 While another view is shown, the hidden terminal does not take keyboard focus or key events from that view.
- [ ] #5 The PR body shows a manual check in the running app (attach, switch views several times, type) with a screenshot.
- [ ] #6 `pnpm dark-code:check` passes; `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "terminal attach persistent window"` returned no entries on 2026-12-16.
- **Operator, 2026-12-16:** the report and request quoted above; approved this title.
- **Code.** `desktop-app/src/App.tsx:215-217`; `desktop-app/src/views/ControlViews.tsx` (`SessionsView`, about lines 151 and 227); `desktop-app/src/views/TerminalPane.tsx:46-148` (open, input, resize, cleanup); `control-service/src/terminal.ts` (`attachArgs` line 44).
- **Order (planner, 2026-12-22).** No longer waits on AISDLC-1651. That order existed only because both tasks change the same files; 1651 is blocked on a live reproduction (DEC-0557), PR #3715 for this task is already built, and the operator asked on 2026-12-22 for the critical path to clearing the backlog. AISDLC-1651 rebases on this task instead, and its reproduction must still cover a re-attach.
- **Records.** RFC-0066, AISDLC-1566, AISDLC-1630, AISDLC-1635, AISDLC-1636, AISDLC-1648. AISDLC-1652 (separate window) builds on this task.
