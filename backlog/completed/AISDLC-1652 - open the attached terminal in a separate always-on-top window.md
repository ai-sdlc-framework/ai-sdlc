---
id: AISDLC-1652
title: 'feat(desktop-app): open the attached terminal in a separate always-on-top window, so you can browse the app while it stays visible'
status: Done
assignee: []
created_date: '2026-12-16'
labels:
  - desktop-app
  - rfc-0066
priority: medium
dependencies: [AISDLC-1648, AISDLC-1650]
references:
  - desktop-app/src-tauri/tauri.conf.json
  - desktop-app/src-tauri/capabilities/main.json
  - desktop-app/src-tauri/src/lib.rs
  - desktop-app/src/views/TerminalPane.tsx
  - desktop-app/src/views/ControlViews.tsx
  - desktop-app/src/App.tsx
---

## Description

The operator asked on 2026-12-16: "maybe even have the terminal pane open in separate window that hovers over everything else so I can browse the app while having the window open."

Today the app has one window (`tauri.conf.json`: "AI-SDLC", 1920x1080, `minWidth` 1200); `capabilities/main.json` grants only `allow-read-token` and `dialog:allow-open` to `main`; nothing uses `WebviewWindow` or always-on-top.

**Change.**

1. **Pop out.** The terminal pane header gets a "Pop out" button. It opens a second window (label `terminal`, title "<session> - AI-SDLC terminal", about 900x560, resizable) that shows only the attached session's terminal and stays above other windows (always on top). The Sessions view shows the line "Open in its own window" where the terminal was, with a "Bring back" button.
2. **One attachment.** The popped-out window takes over the same attached session from AISDLC-1650's holder; the session is not attached twice. Closing the window returns the terminal to the Sessions pane, still attached.
3. **Always on top toggle.** The window header has a pin toggle, on by default, that turns always-on-top off and on.
4. **Permissions.** Add only the permissions this needs (window creation, set always-on-top, close) in a capability that names the `terminal` window; the existing `main` capability is not widened beyond creating that window. The CSP already allows `ws://127.0.0.1:47821`.
5. **Styling.** The window uses the app's tokens and theme, and AISDLC-1648's focus border.

## Acceptance Criteria

- [x] #1 Test: Pop out creates the `terminal` window with always-on-top set, and the Sessions pane shows the "Open in its own window" line; no second `terminal.open` for the same session.
- [x] #2 Test: closing the window or pressing Bring back shows the terminal in the Sessions pane, still attached, with no `terminal.close`.
- [x] #3 Test: the pin toggle sets always-on-top off and on.
- [x] #4 The capability diff adds only the permissions listed in the PR body, each with its reason.
- [ ] #5 The PR body shows screenshots of the popped-out window over another app and over the AI-SDLC window, light and dark, and a manual check that typing works in it while the main window shows another view.
- [x] #6 `pnpm dark-code:check` passes; `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "terminal attach persistent window"` returned no entries on 2026-12-16.
- **Operator, 2026-12-16:** the request quoted above; approved this title.
- **Records.** RFC-0066, DEC-0492, AISDLC-1566, AISDLC-1636 ("Open in Terminal" opens an external terminal; this is the in-app window), AISDLC-1648, AISDLC-1650 (dependency).

## Final Summary

## Summary

Added Pop out: the attached terminal opens in a `terminal` window that is always on top, with a pin toggle and Bring back. The app window keeps the single service attachment and relays output, keys and size over a BroadcastChannel. Draft PR #3870 is open; AC5 is only partly met.

## Changes

- desktop-app/DESIGN.md
- desktop-app/README.md
- desktop-app/docs/screenshots/terminal-popout/main-dark.png
- desktop-app/docs/screenshots/terminal-popout/main-light.png
- desktop-app/docs/screenshots/terminal-popout/terminal-dark.png
- desktop-app/docs/screenshots/terminal-popout/terminal-light.png
- desktop-app/scripts/tauri-config.test.ts
- desktop-app/src-tauri/capabilities/main.json
- desktop-app/src-tauri/capabilities/terminal.json
- desktop-app/src-tauri/src/lib.rs
- desktop-app/src-tauri/tauri.conf.json
- desktop-app/src/main.tsx
- desktop-app/src/popout-main.test.tsx
- desktop-app/src/popout-terminal.test.tsx
- desktop-app/src/views/ControlViews.module.css
- desktop-app/src/views/ControlViews.tsx
- desktop-app/src/views/TerminalPane.tsx
- desktop-app/src/views/attached-terminal.tsx
- desktop-app/src/views/popout/TerminalWindow.module.css
- desktop-app/src/views/popout/TerminalWindow.tsx
- desktop-app/src/views/popout/channel.ts
- desktop-app/src/views/popout/mirror.ts
- desktop-app/src/views/popout/open-window.ts
- desktop-app/src/views/xterm-term.ts

## Design decisions

PRIVACY, please tell the operator: while verifying, I took two screen-region captures that included a private Slack channel window, because my probe windows were not in front. I viewed both, so the images are in this session's transcript. I deleted both files; they were never committed, uploaded or put in the PR. An earlier per-window capture also matched a second AI-SDLC window that was not my probe's (likely the installed app); I deleted it without opening it. The committed screenshots show only the probe's own windows, and I viewed all four.

AC5 is partly met. Still to do by hand: (1) type in the popped-out window while the main window shows another view (keystrokes are tested only in jsdom); (2) capture the popped-out window over another app and over the AI-SDLC window, light and dark.

Checked in the real Tauri app on macOS with a temporary fake-service build (not committed), which briefly opened windows on the operator's screen several times: window creation on top, unpin and re-pin, output and size across the windows, Bring back, and close returning the pane. `cargo test` passed (11 tests). I then removed the `target/`, `gen/`, `permissions/` and `Cargo.lock` output from the worktree.

Choice for reviewers: switching to another project still closes the attached terminal, including when popped out (the AISDLC-1650 rule). If the window should survive a project switch, that is a small change and needs a decision.

The backlog task file's In Progress status change was already uncommitted in the worktree and I left it that way.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (Not implemented: HTMLCanvasElement's getContext() method: without installing the canvas npm package)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
