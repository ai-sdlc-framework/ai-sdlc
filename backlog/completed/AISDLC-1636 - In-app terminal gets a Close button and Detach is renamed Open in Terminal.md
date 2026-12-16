---
id: AISDLC-1636
title: 'fix(desktop-app): the in-app terminal gets a Close button, and Detach is renamed "Open in Terminal"'
status: Done
assignee: []
created_date: '2026-12-15'
labels:
  - desktop-app
  - rfc-0066
priority: high
dependencies:
  - AISDLC-1635
references:
  - desktop-app/src/views/TerminalPane.tsx
  - desktop-app/src/views/TerminalPane.test.tsx
  - desktop-app/src/views/ControlViews.tsx
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the operator said on 2026-12-15, looking at the Sessions view with `ai-sdlc-planner` attached, "there is also no way to close it, there is just a detach button that opens it in a terminal then I have to close it through the terminal". Confirmed in code: the only action on the pane is `Detach`, which calls `hierarchy.openTerminal` (opens the session in the Terminal app) and then ends the in-app attachment; `ControlViews.tsx` sets `selected` on Attach and never clears it, so the pane cannot be dismissed without opening a Terminal window. The requirement stands. 2. Deleted: the "Detach" label (it does two things). 3. Simplified: two buttons, each doing one thing. 4. Accelerated: none. 5. Automated: none.

**Change.**

1. **Close.** A `Close` button in the pane header ends the in-app attachment (closes the terminal through the service exactly as unmount does today, so AISDLC-1635 gives the session its size back) and removes the pane: the Sessions view clears `selected`. Nothing opens; the session keeps running. `Escape` while focus is on the pane header (not inside the terminal, where Escape belongs to the agent) does the same.
2. **Open in Terminal.** The current Detach button is renamed `Open in Terminal`; behaviour unchanged (opens the session in the Terminal app, ends the in-app attachment). The "Detached. The session keeps running in the Terminal app." notice keeps its "Attach again" button and gains Close.
3. **Attach toggles.** Pressing Attach on the session that is already shown (the button is `aria-pressed`) closes it, like Close.

## Acceptance Criteria

- [x] #1 `TerminalPane` / Sessions view tests: Close ends the terminal (the service's close call is made), removes the pane and does not call `hierarchy.openTerminal`; Open in Terminal calls `hierarchy.openTerminal` as Detach did; Attach on the shown session closes it.
- [x] #2 No button labelled "Detach" remains; button accessible names are `Close terminal for <session>` and `Open <session> in Terminal`.
- [x] #3 The PR body shows screenshots of the Sessions view with a session attached (header with both buttons) at 1920x1080 light and dark, next to the operator's 2026-12-15 screenshot, and lists every remaining difference with its reason.
- [x] #4 Only token colours and sizes from `desktop-app/src/design/tokens.css`; `pnpm dark-code:check` passes.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "in-app terminal size"` returned no entries on 2026-12-15.
- **Operator, 2026-12-15:** the request quoted above.
- **Records.** RFC-0066, DEC-0492, AISDLC-1566 (in-app terminal and the Detach button), AISDLC-1630, AISDLC-1635 (resize to the pane; this task depends on it because both change `TerminalPane.tsx`).

## Final Summary

## Summary

The in-app terminal pane now has a Close button, and Detach is renamed "Open in Terminal". Close, Escape on the pane header and Attach on the shown session end the attachment and remove the pane, and the session keeps running. Draft PR #3685 is open.

## Changes

- desktop-app/src/views/TerminalPane.tsx
- desktop-app/src/views/TerminalPane.test.tsx
- desktop-app/src/views/ControlViews.tsx
- docs/operations/cli-hierarchy.md
- docs/operations/control-service-runbook.md
- desktop-app/docs/screenshots/terminal-close/sessions-1920-light.png
- desktop-app/docs/screenshots/terminal-close/sessions-1920-dark.png
- backlog/tasks/AISDLC-1636 - In-app terminal gets a Close button and Detach is renamed Open in Terminal.md

## Design decisions

pnpm dark-code:check passes, and patch coverage in the pre-push hook was 38/38 lines. The screenshots use the real app components with a stubbed service; the change was not tried against a live session in the Tauri shell. The operator screenshot shown in the PR is the one already committed at desktop-app/docs/screenshots/terminal-resize/operator-2026-12-15.png. The required accessible name 'Open <session> in Terminal' does not contain the visible text 'Open in Terminal' as one string, which is a WCAG 2.5.3 (label in name) point reviewers may raise. I followed the acceptance criterion. Beyond the task text, focus returns to the Attach button after closing, and two operator docs that named the Detach button were updated. The commit also carries the task file's 'In Progress' status change that was already in the worktree. The desktop-app tests print 'ReferenceError: document is not defined' from src/keys/panes.ts, which this change does not touch; vitest still exits 0.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (Not implemented: HTMLCanvasElement's getContext() method: without installing the canvas npm package)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
