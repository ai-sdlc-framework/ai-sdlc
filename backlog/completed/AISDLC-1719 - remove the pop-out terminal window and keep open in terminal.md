---
id: AISDLC-1719
title: 'fix(desktop-app): remove the pop-out terminal window; Open in Terminal is the way to get a separate window'
status: Done
assignee: []
created_date: '2026-12-24'
labels:
  - desktop-app
  - rfc-0066
priority: low
dependencies:
  - AISDLC-1652
  - AISDLC-1706
references:
  - desktop-app/src/views/TerminalPane.tsx
  - desktop-app/src/views/attached-terminal.tsx
  - desktop-app/src/views/ControlViews.tsx
  - desktop-app/src/main.tsx
  - desktop-app/src-tauri/src/lib.rs
  - desktop-app/e2e/typing.e2e.test.ts
drift_status: flagged
drift_checked: '2026-12-24'
drift_log:
  - date: '2026-12-24'
    type: dep-resolved
    detail: Dependency AISDLC-1652 has been completed
    resolution: flagged
  - date: '2026-12-24'
    type: dep-resolved
    detail: Dependency AISDLC-1706 has been completed
    resolution: flagged
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: a separate native window for the attached terminal (AISDLC-1652) is not what the operator wanted. On 2026-12-24 the operator reported that typing in it still fails and said: "if I wanted a new window of the terminal I would just ask you to open it in the terminal app which handles everything from typing just fine", and "just switch it to open in terminal for now". 2. Deleted: the pop-out window and everything that exists only for it. 3. Simplified: the pane header keeps one way out, the existing "Open in Terminal" button (`hierarchy.openTerminal`). 4. Accelerated: none. 5. Automated: none.

**Change.**

1. Remove the "Pop out" button and its props from `TerminalPane`, the pop-out state and mirror from `attached-terminal.tsx`, the "popped" line in `ControlViews.tsx` with its style, and the terminal-window branch in `main.tsx`.
2. Delete `desktop-app/src/views/popout/` and its tests, the native window handling in `src-tauri/src/lib.rs`, and the `terminal` capability, with any permission in `main.json` that only the pop-out needs.
3. Keep the embedded pane as it is. Keep its cases in the end-to-end typing test, its pointer and focus records, and the part of the native check that covers it; remove only the pop-out cases.
4. Update `desktop-app/README.md` and the comment in `.github/workflows/ai-sdlc-gate.yml` that name the pop-out page.

**Not in scope.** The operator's original wish is a simulated terminal window that hovers over the views inside the application. It is deferred ("It's not a high priority right now"). Do not build it or leave scaffolding for it.

## Acceptance Criteria

- [x] #1 The pane header has no "Pop out" button, and a test shows that "Open in Terminal" opens the session in the Terminal app and ends the attachment while the session keeps running.
- [x] #2 No code, style, Tauri window handling or capability that only the pop-out used remains; a search of `desktop-app/` for `popout`, `pop-out` and `popped` finds nothing outside CHANGELOG.md.
- [x] #3 The embedded pane's end-to-end typing cases still run and pass.
- [x] #4 `pnpm dark-code:check` passes; `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "desktop app terminal pop-out window"` returned no entries on 2026-12-24.
- **Records.** AISDLC-1652 (added the pop-out), AISDLC-1706 (typing problem, not reproduced), DEC-0637 (native focus check, withdrawn because the window is removed). AISDLC-1651 is about the embedded pane and is not changed by this task.

## Final Summary

## Summary

Fixed the round-1 finding. desktop-app/README.md no longer mentions the terminal window, terminal.json, the BroadcastChannel or core:webview:allow-create-webview-window. It now lists main.json's three permissions, and the window=terminal diagnostics sentence is removed.

## Changes

- desktop-app/README.md

## Design decisions

Resumed round: I committed only and the orchestrator pushes. The remaining 'Terminal window' hits in README.md and scripts/native-focus-check.mjs refer to the macOS Terminal app, so I left them.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
