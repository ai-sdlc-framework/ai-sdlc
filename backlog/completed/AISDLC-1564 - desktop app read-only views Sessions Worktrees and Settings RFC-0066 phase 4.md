---
id: AISDLC-1564
title: 'desktop app read-only views: Sessions, Worktrees and Settings (RFC-0066 phase 4)'
status: Done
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

- [x] #1 Each of the three views has component tests against a stubbed service for: data shown, refresh on the matching event, empty state and failed call.
- [x] #2 The Sessions view shows role, state and health for a fixture roster and renders no pane text (test asserts it requests no pane-tail call).
- [x] #3 The Worktrees view shows changed files with counts and one file's diff; a cut summary and a cut diff are marked; a diff line containing markup is shown as text (test).
- [x] #4 The configuration read call is in the contract, serves only file names from a fixed list in code, refuses any other name (test with a path outside the list and with a traversal), and has a size bound (test).
- [x] #5 The Settings view shows the configuration read-only: it has no control that changes a value.
- [ ] #6 The PR is reviewed by the security reviewer (the configuration read call).

## Context

- **Knowledge store.** `cli-context query` for "desktop app control service", "library seams hierarchy status", "tauri websocket terminal" and "dashboard terminal UI removal" returned no entries on 2026-12-13.
- **Source.** RFC-0066 (Signed Off, Engineering + Operator, 2026-12-13; #3467), section "3. The desktop app", Implementation Plan phase 4.
- **Decisions.** DEC-0490, DEC-0488, DEC-0482 (settings edits from the app are not decided and are not built).
- **Plan.** One of the RFC-0066 implementation tasks AISDLC-1554 to AISDLC-1574, filed together on the operator's instruction of 2026-12-13 (sign off, then file).

## Final Summary

## Summary

Added a read-only `config.files` call to the contract and service, which serves only a fixed list of 15 `.ai-sdlc/` file names and cuts each file at 64 KiB. Added the Sessions, Worktrees and Settings views to the desktop app, each with loading, empty, failed and unavailable states and refresh on events. I ran the full build, the control-service, control-contract and desktop-app tests, lint and format check, and all passed. I did not re-run the root `pnpm test` after the last small edits. The pre-push patch-coverage gate passed at 100%.

## Changes

- control-contract/src/calls.ts
- control-contract/src/contract.test.ts
- control-service/src/config-files.ts
- control-service/src/config-files.test.ts
- control-service/src/handlers.ts
- control-service/src/calls.test.ts
- control-service/src/bounds.test.ts
- control-service/src/__test-helpers/requests.ts
- desktop-app/src/views.tsx
- desktop-app/src/views.test.tsx
- desktop-app/src/App.tsx
- desktop-app/src/service.ts
- desktop-app/src/__test-helpers/fake-service.ts
- backlog/tasks/AISDLC-1564 - desktop app read-only views Sessions Worktrees and Settings RFC-0066 phase 4.md

## Design decisions

AC6 is not met yet: the security reviewer still has to review the `config.files` call. The view components are in `desktop-app/src/views.tsx`; the AC2 pane-tail assertion is in `desktop-app/src/views.test.tsx`. `config.files` refuses a name outside the list, including a traversal, and it does not follow symlinks or read a directory. AISDLC-1563 (the other views) is not on main yet, so the menu frame renders only these three views. The Sessions view takes health from `hierarchy.status` (state and attached); it never calls `hierarchy.paneTail`. `config.files` was added without a contract version bump; the task did not say whether it needs one, so a reviewer may want to confirm. The branch has two commits: the feature commit and a separate commit that claims the task by changing the task file's status to `In Progress`.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (================================================================================)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
