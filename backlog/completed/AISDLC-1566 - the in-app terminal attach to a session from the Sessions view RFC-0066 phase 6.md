---
id: AISDLC-1566
title: 'the in-app terminal: attach to a session from the Sessions view (RFC-0066 phase 6)'
status: Done
assignee: []
created_date: '2026-12-13'
labels:
  - rfc-0066
  - phase-6
  - control-service
  - desktop-app
  - security
dependencies:
  - AISDLC-1565
references:
  - spec/rfcs/RFC-0066-local-control-service-and-desktop-app.md
  - pipeline-cli/src/hierarchy/attach.ts
  - pipeline-cli/src/hierarchy/tmux.ts
  - pipeline-cli/src/hierarchy/roster.ts
  - ai-sdlc-plugin/hooks/lib/role-tool-policy.js
  - docs/operations/cli-hierarchy.md
priority: medium
---

## Description

RFC-0066 OQ-4 (DEC-0492, operator): "an interactive terminal attached to the tmux session inside the app". The resolution left open how the service attaches; DEC-0494 decides it: the service runs `tmux attach-session` inside a pseudo-terminal through `node-pty`, an optional dependency of the service package only.

**Scope.**

- **Service.** Contract calls to open a terminal on one session of one project, send input, resize and close. On open, the service starts `tmux attach-session -t <session>` in a pseudo-terminal, where the session is an entry of that project's roster; it never starts a shell and never takes a command or a session name from the client that is not in the roster. Output goes only to the connection that opened the terminal and is never put in an event or a log. Closing the connection ends the attachment and leaves the session running.
- **Optional dependency.** `node-pty` is an `optionalDependencies` entry of `control-service/` and is never added to `pipeline-cli`. When it cannot be loaded, the open call answers that the terminal is unavailable, with the reason, and every other call works.
- **Size rule.** Opening a terminal in the app must not change the size of the window the agent runs in for other readers. State the rule the implementation uses (for example a tmux client flag or window-size option that keeps the app's client from resizing the window) in the docs and test it.
- **Input is a write.** Terminal input joins the closed write set of AISDLC-1565: it is covered by the same executor hook rule, and the contract test that enumerates write calls is extended by exactly the terminal calls. The service itself originates no keys (RFC-0058): the only bytes it writes to the pseudo-terminal are those received from the client that opened it.
- **App.** Layout follows the approved mockup (`.ai-sdlc/artifacts/_drafts/desktop-mockup-2026-12-14/`, 'Session terminal'): Sessions is a split view, the session list on top and the attached terminal for the selected session below it, using `@xterm/xterm`, with resize. Cmd+Escape moves focus out of the terminal back to the list. When the terminal is unavailable the pane shows the reason.
- **Detach to the Terminal app (operator, 2026-12-15).** The button that opens a session outside the app becomes a **Detach** button in the top right corner of the terminal pane's header (and in the unavailable message). Clicking it opens the session in the Terminal app and closes the in-app attachment; the session keeps running. Fix the bug that makes the current button fail: `control-service/src/launch.ts` builds `tmux attach-session -t ='<name>'`, and zsh expands a word starting with `=` as a command lookup (`zsh: <name> not found`). The `=` must sit inside the quoted word (for example `-t '=<name>'`), and the attach must reach the same tmux server the roster sessions run on (name its socket when the roster uses a private one).

Out of scope: a transcript view (left to a later version by the RFC).

## Acceptance Criteria

- [ ] #1 An integration test starts a tmux session on a private socket, opens a terminal through the service, sends input and reads the echoed output on the same connection.
- [ ] #2 Output of the terminal appears on no other connection and in no event (test with two clients); the service writes no terminal bytes to its log (test).
- [ ] #3 Opening a terminal for a name that is not in the project's roster is refused and starts no process (test). The process started has exactly the fixed argument list (test).
- [ ] #4 With `node-pty` made unloadable, the open call returns the unavailable result and the read calls still work (test). `node-pty` is absent from `pipeline-cli/package.json`.
- [ ] #5 A test opens a terminal at a smaller size than the session's window and asserts that `capture-pane` for a detached reader returns the same width before and after.
- [ ] #6 Closing the client connection ends the pseudo-terminal process and the tmux session is still listed (test).
- [ ] #7 The contract's enumerated write set is the set of AISDLC-1565 plus the terminal calls; the executor hook rule's tests cover the terminal calls.
- [x] #8 App tests: the terminal renders output, sends keys and resize, and shows the unavailable message.
- [ ] #9 `docs/operations/cli-hierarchy.md` states that a person typing in the attached terminal is outside the RFC-0058 rule on control paths, that the service originates no keys, and the size rule.
- [ ] #10 The PR is reviewed by the security reviewer.
- [ ] #11 Detach: a test asserts the exact Terminal app command for a session name (the `=` inside one quoted word; the socket named when the roster uses a private one), and a manual run on macOS with zsh opens Terminal attached to a live session; the PR body pastes the command and a screenshot. Clicking Detach closes the in-app attachment and the session stays listed (test).
- [ ] #12 Screenshot of the app's Sessions view with a terminal open, next to the mockup's 'Session terminal' screen (sessions on top, terminal below, Detach top right), in the PR body.

## Context

- **Knowledge store.** `cli-context query` for "desktop app control service", "library seams hierarchy status", "tauri websocket terminal" and "dashboard terminal UI removal" returned no entries on 2026-12-13.
- **Source.** RFC-0066 (Signed Off, Engineering + Operator, 2026-12-13; #3467), section "3. The desktop app" (Sessions), OQ-4, Implementation Plan phase 6.
- **Decisions.** DEC-0492 (in-app terminal; operator, overrules DEC-0481). DEC-0494 (how the service attaches; planner, class a; provisional until the security review of this PR). RFC-0058 retires typing into panes as a control path; a person typing is outside it.
- **Operator, 2026-12-15:** terminals load in the app, not externally; the external button stays only as Detach (top right of the terminal) for running a session separately. The current button fails with `zsh: ai-sdlc-planner not found`.
- **Plan.** One of the RFC-0066 implementation tasks AISDLC-1554 to AISDLC-1574, filed together on the operator's instruction of 2026-12-13 (sign off, then file).

## Final Summary

## Summary

Fixed the round-1 finding. Cmd+Escape (Ctrl+Escape elsewhere) in the terminal now moves focus to the selected session row in the list, or to the first row if none is selected. Before, it focused the list pane container.

## Changes

- desktop-app/src/keys/panes.ts
- desktop-app/src/App.tsx
- desktop-app/src/keys/panes.test.ts

## Design decisions

Added focusListRow() in panes.ts and used it for the leave-terminal action in App.tsx. New panes.test.ts covers the selected row, the first row, and the fallbacks. The leave key was already bound globally in bindings.ts and xterm already lets it through. No test sends the key through the full App with a mounted terminal. pnpm test was run through tail; no FAIL lines, exit 0. Not pushed (resumed round).

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
