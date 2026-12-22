---
id: AISDLC-1683
title: 'feat(desktop-app): write terminal pointer and focus diagnostics to the app log, never typed keys or terminal text'
status: In Progress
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
- [ ] #1 With a pane mounted, each event above writes one `info` record with tag, classes, active element, `buttons`, cursor and pointer position; with no pane mounted, nothing is written and no listener stays (test).
- [ ] #2 Pointer moves write only when the element or cursor under the pointer changes, so moving within one element adds no records (test).
- [ ] #3 The record says whether the attach came from "Attach" or "Attach again" (test).
- [ ] #4 A test types keys and feeds terminal output carrying a marker string, and no record contains it; an element with that marker as text, value and `aria-label` also leaves no trace.
- [ ] #5 The PR body says where the log is and what to look for after the next occurrence.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
<!-- AC:END -->
