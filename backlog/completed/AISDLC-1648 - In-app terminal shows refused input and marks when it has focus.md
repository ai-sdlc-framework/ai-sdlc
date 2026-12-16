---
id: AISDLC-1648
title: 'fix(desktop-app): show refused terminal input in the pane and refocus the terminal on click'
status: Done
assignee: []
created_date: '2026-12-16'
labels:
  - desktop-app
  - rfc-0066
priority: high
dependencies: []
references:
  - desktop-app/src/views/TerminalPane.tsx
  - desktop-app/src/views/TerminalPane.test.tsx
  - desktop-app/src/views/TerminalPane.module.css
  - desktop-app/src/views/xterm-term.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: on 2026-12-16 the operator reported "I'm unable to type into the tmux pane in the desktop app" (pane attached to `ai-sdlc-planner`); a few minutes later typing worked again with no change made. The planner could not tell why: `TerminalPane.tsx` drops every outcome of `terminal.input` and `terminal.resize` (`api.call(...).catch(() => undefined)`, and an `ok: false` refusal is never read), and the terminal takes focus only once, when the open call answers. The most likely cause was lost keyboard focus, with nothing on screen to show it. The operator then asked: "when we have focus on the terminal could we have a white border highlight the borders of the terminal so have some form of visual indicator that the focus is on the terminal window." The requirement stands. 2. Deleted: the silent `catch(() => undefined)` on input and resize. 3. Simplified: one refusal line, reusing the pane's existing `refusal` state and `ErrorState`. 4. Accelerated: none. 5. Automated: none.

**Change.**

1. **Refused or failed input is shown.** When a `terminal.input` or `terminal.resize` call answers `ok: false` or fails (closed connection, timeout), the pane shows one `ErrorState` line under its header naming the reason (for example "Your keys did not reach the session: not-a-terminal-of-this-connection"). Repeated failures replace the line; they do not stack. The next successful input clears it. `terminal.close` stays silent (the pane is going away).
2. **Click refocuses the terminal.** A mouse-down anywhere in the terminal area (the `data-terminal` host and the space around the emulator) puts keyboard focus in the emulator (`term.focus()`), so a click always makes typing work again. The header buttons keep their own focus.
3. **Focus border.** While keyboard focus is inside the terminal, the terminal area shows a visible border all round (2px). In the dark theme it is white, as the operator asked: use `--color-text` (`#ececef` dark). In the light theme the same token is near-black, so the indicator stays visible on a light background. When focus leaves the terminal the border goes back to the normal pane border. The emulator does not resize or shift when the border appears: reserve the border width at all times (transparent when not focused) or use an outline/inset shadow.

## Acceptance Criteria

- [x] #1 `TerminalPane` tests: a `terminal.input` call that answers `ok: false` shows its reason in the pane; a rejected call shows the error message; a later successful input clears it; several failures show one line.
- [x] #2 `TerminalPane` tests: a mouse-down on the terminal area calls the emulator's `focus()`; a click on a header button does not.
- [x] #3 The terminal area has the focus border exactly while focus is inside it (`:focus-within` or equivalent, covered by a test or a CSS assertion), with no change in emulator columns or rows when the border appears.
- [x] #4 The PR body shows screenshots of the Sessions view with a session attached at 1920x1080, light and dark, focused and unfocused, next to the approved mockup (`.ai-sdlc/artifacts/_drafts/desktop-mockup-2026-12-14/`), and lists every remaining difference with its reason.
- [x] #5 Only token colours and sizes from `desktop-app/src/design/tokens.css`; `pnpm dark-code:check` passes.
- [x] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "terminal focus"` returned no entries on 2026-12-16.
- **Operator, 2026-12-16:** the two requests quoted above.
- **Code.** `desktop-app/src/views/TerminalPane.tsx:66-69` (input and resize outcomes dropped), `:104` (the only `term.focus()` call); the service's refusals for input are in `control-service/src/terminal.ts:317-329`.
- **Records.** RFC-0066, DEC-0492, AISDLC-1566 (in-app terminal), AISDLC-1630, AISDLC-1635, AISDLC-1636, AISDLC-1637 (later terminal pane changes, all landed).

## Final Summary

## Summary

The terminal pane now shows one line with the reason when input or resize is refused or fails, refocuses the emulator on a mouse-down in the terminal area, and draws a 2px token-colour border while focus is inside. Opened as draft PR 3702 with screenshots.

## Changes

- desktop-app/src/views/TerminalPane.tsx
- desktop-app/src/views/TerminalPane.module.css
- desktop-app/src/views/TerminalPane.test.tsx
- desktop-app/docs/screenshots/terminal-focus/app-1920-light-focused.png
- desktop-app/docs/screenshots/terminal-focus/app-1920-light-unfocused.png
- desktop-app/docs/screenshots/terminal-focus/app-1920-dark-focused.png
- desktop-app/docs/screenshots/terminal-focus/app-1920-dark-unfocused.png
- desktop-app/docs/screenshots/terminal-focus/app-1920-dark-refused.png
- desktop-app/docs/screenshots/terminal-focus/mockup-light.png
- desktop-app/docs/screenshots/terminal-focus/mockup-dark.png

## Design decisions

Screenshots come from headless Chrome with gallery sample data and a stub terminal service, not the Tauri WebKit window, so the focus border and click refocus were not checked in the real app. The full verification and dark-code:check ran before the final rebase onto origin/main; the pre-push hook passed after it (affected desktop-app tests, patch coverage 20/20 lines). The task file in the worktree (/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1648/backlog/tasks/) has an uncommitted status change to In Progress that was not made by this run's edits; it is left uncommitted and the task has not been moved to backlog/completed/.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (Not implemented: HTMLCanvasElement's getContext() method: without installing the canvas npm package)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
