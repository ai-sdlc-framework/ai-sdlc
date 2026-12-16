---
id: AISDLC-1635
title: 'feat(control-service): the in-app terminal resizes the session to fill its pane while attached and gives the size back on Detach'
status: Done
assignee: []
created_date: '2026-12-15'
labels:
  - desktop-app
  - control-service
  - rfc-0066
priority: high
dependencies:
  - AISDLC-1631
references:
  - control-service/src/terminal.ts
  - control-service/src/terminal.test.ts
  - desktop-app/src/views/TerminalPane.tsx
  - desktop-app/src/views/TerminalPane.test.tsx
  - desktop-app/src/views/xterm-term.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: on 2026-12-15 the operator sent a screenshot of the Sessions view with `ai-sdlc-planner` attached: the terminal drew in a small block at the top left and tmux filled the rest of the pane with dots; they asked "why isn't the terminal window taking up the whole space?". Part of it was a stale control service (rebuilt and restarted the same day, so the AISDLC-1630 size report is live), but the size rule in `terminal.ts` (AISDLC-1566, AISDLC-1630) keeps the window at the agent's own size by design, so even with the fix the terminal fills only part of the pane. Offered (a) resize the session to the pane while attached or (b) scale the font, the operator chose (a): "file the follow-up to resize the session to the pane". This reverses the size rule "the app's client must not change the size of the window the agent runs in"; DEC-0494 named the resize as an accepted cost, and the operator's instruction is the authority for the reversal. 2. Deleted: the `window-size manual` pin and the `-f ignore-size` attach flag, and the "the session keeps its own window size" header text. 3. Simplified: the window follows the app's client while it is attached; tmux restores sizing from the remaining clients after it leaves. 4. Accelerated: a screenshot next to the operator's shows it in one look. 5. Automated: nothing new.

**Change.**

1. **Service (`control-service/src/terminal.ts`).** While at least one app terminal is attached to a session, the session's window takes the size of the most recently resized app terminal: `terminal.open` and `terminal.resize` set the pty size and make tmux size the window to it (for example `set-option -w window-size manual` plus `resize-window -x <cols> -y <rows>` on the session's window, or attach without `ignore-size` with `window-size latest` — pick the variant that works with the agent's own tmux client still attached, and say which in the PR). After the last app terminal detaches or its connection drops, unset the window option so tmux sizes the window from its remaining clients again (the agent's own terminal); the agent's window is never left at the app's size. Keep the existing per-session attach count.
2. **App (`TerminalPane.tsx`, `xterm-term.ts`).** The emulator fits the pane (as before AISDLC-1630's fixed size) and every pane resize (window, split, sidebar) sends `terminal.resize`; no dotted fill area remains. The header shows `<cols> × <rows>` and states that the session follows this pane while attached. Detach and closing the view give the size back (item 1).
3. **Several app terminals on one session** (two windows of the app): the last one resized wins; the others show tmux's dotted fill for the overflow. Document it in the code comment; no extra logic.

Out of scope: font scaling; changing how the agent's own terminal is sized when nothing from the app is attached.

## Acceptance Criteria

- [x] #1 `terminal.test.ts`: attach sets the window to the requested size; a resize resizes the window; detaching the last app terminal unsets the window option; a dropped connection unsets it too; two attached terminals keep the window option until both are gone.
- [x] #2 `TerminalPane.test.tsx`: the emulator fits the pane; a pane resize sends `terminal.resize` with the fitted size; the header text states the session follows the pane.
- [ ] #3 Manual check on a live hierarchy session, written in the PR: attach in the app, the terminal fills the pane with no dotted area; resize the app window and the agent's TUI redraws at the new size; Detach and the session's own terminal returns to its own size.
- [x] #4 The PR body shows screenshots of the Sessions view with a session attached at 1920x1080 light and dark and at 1200px wide, placed next to the operator's 2026-12-15 screenshot, and lists every remaining difference with its reason.
- [x] #5 Only token colours and sizes from `desktop-app/src/design/tokens.css`; `pnpm dark-code:check` passes.
- [x] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "in-app terminal size"` returned no entries on 2026-12-15.
- **Operator, 2026-12-15:** the screenshot and question quoted above; chose option (a).
- **Records.** RFC-0066, DEC-0492 (interactive terminal in the app), DEC-0494 (attach through node-pty; resize named as a cost), AISDLC-1566 (in-app terminal), AISDLC-1630 (fixed size, size report; merged as #3660). Depends on AISDLC-1631 because both change the Sessions view.

## Final Summary

## Summary

While an app terminal is attached, the session's window now takes that terminal's size (`tmux resize-window`, with `ignore-size` removed). After the last terminal ends it gets its earlier size back and `window-size` is unset. The emulator fits the pane again, and two layout faults that clipped its last rows are fixed. Draft PR 3682 is open.

## Changes

- control-contract/src/calls.ts
- control-service/src/terminal.ts
- control-service/src/terminal.test.ts
- desktop-app/src/views/TerminalPane.tsx
- desktop-app/src/views/TerminalPane.test.tsx
- desktop-app/src/views/TerminalPane.module.css
- desktop-app/src/views/ControlViews.module.css
- desktop-app/src/views/xterm-term.ts
- docs/operations/cli-hierarchy.md
- docs/operations/control-service-runbook.md
- desktop-app/docs/screenshots/terminal-resize/operator-2026-12-15.png
- desktop-app/docs/screenshots/terminal-resize/sessions-1920-light.png
- desktop-app/docs/screenshots/terminal-resize/sessions-1920-dark.png
- desktop-app/docs/screenshots/terminal-resize/sessions-1200-light.png

## Design decisions

AC3 is only partly checked, so it is not listed as met. I checked it with headless Chromium, this branch's control service, private tmux sockets, a second tmux client and a stand-in TUI. It still needs a check in the Tauri app on a live Claude Code hierarchy session; rebuild and restart the control service first.

The AC4 screenshots come from that same setup, so their session data is fixture data. The repository is public, and the PR includes the operator's 2026-12-15 screenshot as AC4 asks. It shows session names, command lines and a /tmp socket path; remove it if that should not be published.

Full build, test, lint, format:check and dark-code:check passed before the rebase onto the new origin/main (AISDLC-1632). After the rebase I did not rerun them by hand. The pre-push run printed a passing patch-coverage result (66/66 lines).

Beyond the listed files, I changed ControlViews.module.css to stop the terminal running below the fold, and updated the two operations docs and a contract comment. `terminal.open` no longer sends the optional `size`; the field remains in the contract.

Known limit: if the service is killed while attached, the window keeps the app's size. The PR gives the command to clear it.

The backlog task file has an uncommitted status change (To Do to In Progress) that I did not make; I left it out of the commit.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (Not implemented: HTMLCanvasElement's getContext() method: without installing the canvas npm package)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
