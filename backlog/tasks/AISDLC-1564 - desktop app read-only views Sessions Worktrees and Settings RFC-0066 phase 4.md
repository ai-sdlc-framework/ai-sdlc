---
id: AISDLC-1564
title: 'desktop app read-only views: Sessions, Worktrees and Settings (RFC-0066 phase 4)'
status: In Progress
assignee: []
created_date: '2026-12-13'
labels:
  - rfc-0066
  - phase-4
  - desktop-app
dependencies:
  - AISDLC-1562
references:
  - spec/rfcs/RFC-0066-local-control-service-and-desktop-app.md
priority: medium
---

## Description

The remaining three per-project views of RFC-0066 section "3. The desktop app", read-only.

**Scope.**

- **Sessions.** The roster with role, state and health for each session, from the `./hierarchy` reads, refreshed on events. No pane text is shown in this task: the terminal is AISDLC-1566, and the button that opens a session in a terminal outside the app is AISDLC-1565.
- **Worktrees.** Each worktree with its task, branch and PR; its changed files with added and removed line counts; the diff of one file. A diff summary or a file diff that the service cut says so. Diff text is rendered as text, never as markup. The "open in editor" button is AISDLC-1565.
- **Settings.** The project's configuration, read-only. This needs one read call that the phase 1 seams do not have: add to the contract and the service a call that returns the project's configuration files under `.ai-sdlc/` that are plain configuration (a fixed list of file names in code; never a file outside that list, never a secret or a token file), each with a size bound. Start, stop and restart of the hierarchy are AISDLC-1565.
- Empty, failed and unavailable states as in AISDLC-1563.

## Acceptance Criteria

- [ ] #1 Each of the three views has component tests against a stubbed service for: data shown, refresh on the matching event, empty state and failed call.
- [ ] #2 The Sessions view shows role, state and health for a fixture roster and renders no pane text (test asserts it requests no pane-tail call).
- [ ] #3 The Worktrees view shows changed files with counts and one file's diff; a cut summary and a cut diff are marked; a diff line containing markup is shown as text (test).
- [ ] #4 The configuration read call is in the contract, serves only file names from a fixed list in code, refuses any other name (test with a path outside the list and with a traversal), and has a size bound (test).
- [ ] #5 The Settings view shows the configuration read-only: it has no control that changes a value.
- [ ] #6 The PR is reviewed by the security reviewer (the configuration read call).

## Context

- **Knowledge store.** `cli-context query` for "desktop app control service", "library seams hierarchy status", "tauri websocket terminal" and "dashboard terminal UI removal" returned no entries on 2026-12-13.
- **Source.** RFC-0066 (Signed Off, Engineering + Operator, 2026-12-13; #3467), section "3. The desktop app", Implementation Plan phase 4.
- **Decisions.** DEC-0490, DEC-0488, DEC-0482 (settings edits from the app are not decided and are not built).
- **Plan.** One of the RFC-0066 implementation tasks AISDLC-1554 to AISDLC-1574, filed together on the operator's instruction of 2026-12-13 (sign off, then file).
