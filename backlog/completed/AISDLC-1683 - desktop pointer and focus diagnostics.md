---
id: AISDLC-1683
title: 'feat(desktop-app): write terminal pointer and focus diagnostics to the app log, never typed keys or terminal text'
status: Done
assignee: []
created_date: '2026-12-22'
labels:
  - desktop-app
  - rfc-0066
priority: high
dependencies: []
references:
  - desktop-app/src/views/TerminalPane.tsx
  - desktop-app/src/views/TerminalPane.test.tsx
  - desktop-app/src/logging.ts
  - desktop-app/src-tauri/src/logging.rs
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: AISDLC-1651 cannot be fixed without evidence from the running app (DEC-0557); a devtools paste needs someone at the Mac at the right moment. 2. Delete: nothing. 3. Simplify: reuse the app log of AISDLC-1673 (`logInfo`; `log:allow-log` is already granted); no new file or command. 4. Accelerate: the next occurrence is captured. 5. Automate: the capture is in the app.

**Precondition:** the DEC-0557 answer `instrument` is recorded on `main`. If it is not, stop and return `prUrl: null` naming DEC-0557.

**Change.** While a terminal pane is mounted, log: `pointerdown`, `mousedown`, `mouseup`, `focusin`, `focusout`, window `blur` and `focus`; changes of the element under the pointer with its computed cursor; which button attached ("Attach again" is in `TerminalPane.tsx`, "Attach" outside it); and the pointer position relative to the window edges. An element is written as tag and class names only. Splitter drags show up as pointer events on the separator.

**Privacy rule.** No keyboard, `input`, `beforeinput`, `paste`, clipboard or composition listener. No `value`, `textContent`, `aria-label`, title, selection or terminal frame data is read: the xterm helper textarea holds typed text.

This records evidence only; the fix stays in AISDLC-1651. PR #3715 (AISDLC-1650, open) also changes `TerminalPane.tsx`; rebase on it if it lands first.

## Context

- Knowledge store: `node pipeline-cli/bin/cli-context.mjs query "desktop terminal pointer focus diagnostics"` returned no results on 2026-12-22.
- DEC-0557 (capture list), AISDLC-1651 (the symptom), AISDLC-1673 (`logging.ts`, `src-tauri/src/logging.rs`: 1 MB files, 4 rotated).

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 With a pane mounted, each event above writes one `info` record with tag, classes, active element, `buttons`, cursor and pointer position; with no pane mounted, nothing is written and no listener stays (test).
- [x] #2 Pointer moves write only when the element or cursor under the pointer changes, so moving within one element adds no records (test).
- [x] #3 The record says whether the attach came from "Attach" or "Attach again" (test).
- [x] #4 A test types keys and feeds terminal output carrying a marker string, and no record contains it; an element with that marker as text, value and `aria-label` also leaves no trace.
- [x] #5 The PR body says where the log is and what to look for after the next occurrence.
- [x] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
<!-- AC:END -->

## Final Summary

## Summary

While a terminal pane is mounted, the desktop app now writes `terminal-diag` records to its log for pointer and focus events, changes of the element or cursor under the pointer, and whether the attach came from "Attach" or "Attach again". This records evidence for AISDLC-1651 and fixes nothing. The draft PR is open.

## Changes

- desktop-app/src/views/pointer-focus-log.ts
- desktop-app/src/views/pointer-focus-log.test.tsx
- desktop-app/src/views/TerminalPane.tsx
- desktop-app/README.md

## Design decisions

The DEC-0557 `instrument` answer is on main, and PR #3715 had already landed. The log is at ~/Library/Logs/dev.ai-sdlc.desktop/desktop.log (1 MB files, 4 rotated); the PR body says what to look for. The records have not been checked in the running Tauri app, only in jsdom tests. The xterm DOM renderer uses many spans, so moving the pointer over terminal text may write many records; copy the log soon after an occurrence. A pane stays mounted on other views, so recording continues there until it is closed. In /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1683, the task file has an uncommitted status change to In Progress that I did not make; I left it unstaged for finalize.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (Not implemented: HTMLCanvasElement's getContext() method: without installing the canvas npm package)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
