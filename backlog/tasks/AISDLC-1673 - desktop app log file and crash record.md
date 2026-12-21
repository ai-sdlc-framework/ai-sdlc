---
id: AISDLC-1673
title: 'feat(desktop-app): write Rust and webview logs to a rotating file and record panics and unhandled errors'
status: To Do
assignee: []
created_date: '2026-12-20'
labels:
  - feat
  - desktop-app
  - observability
priority: high
dependencies: []
references:
  - desktop-app/src-tauri/src/lib.rs
  - desktop-app/src-tauri/Cargo.toml
  - desktop-app/src/main.tsx
  - desktop-app/src/App.tsx
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: AISDLC-1651 (a stuck `<=>` cursor and a dead terminal in the desktop app) could not be reproduced, and DEC-0557 is parked waiting for evidence from the running app. The app leaves no record when something goes wrong: `desktop-app/src-tauri/Cargo.toml` has no log plugin, `lib.rs` has no panic hook and ends in `.expect("error while running the desktop app")`, and the webview has no `window.onerror`, no `unhandledrejection` handler and no React error boundary. Without a record, the next occurrence is lost too. 2. Deleted: nothing. 3. Simplified: one log file written by `tauri-plugin-log` for both the Rust side and the webview, instead of separate mechanisms. 4. Accelerated: none. 5. Automated: none.

Work:

- Add `tauri-plugin-log` (v2) and write to the plugin's per-app log directory (`LogDir`; on macOS `~/Library/Logs/dev.ai-sdlc.desktop/`), rotating by size and keeping a small fixed number of files. A shared log directory for every ai-sdlc process is an open question of the planned local-first observability RFC; do not choose one here, and do not write anywhere else.
- Each record carries the level, a timestamp and the source: `desktop-rust` for Rust records, `desktop-web` for webview records.
- Rust: install a panic hook that writes a `fatal` record with the panic message and location before the process exits. Replace the final `.expect` with code that logs the error as `fatal` before exiting non-zero.
- Webview: forward `console.error`, `window.onerror` and `unhandledrejection` to the log through the plugin's JS API. Wrap the app root in an error boundary that logs the error and component stack and shows a short message instead of a blank window.
- Never log the control-service token (`read_token` result) or terminal contents.

## Context

- Knowledge store: `cli-context query "desktop app logging panic crash"` returned no entries on 2026-12-20.
- DEC-0557 (AISDLC-1651 not reproduced; needs evidence from the running desktop app) is what this task unblocks.
- Operator ruling 2026-12-20: observability work starts with the desktop app.

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Starting the app writes at least one `info` record to a file in the plugin's log directory; records from Rust and from the webview are both present and distinguishable by source.
- [ ] #2 A forced Rust panic (test-only command or unit test of the hook) produces a `fatal` record with the panic message before exit.
- [ ] #3 A thrown error in a React component is caught by the error boundary, logged with its component stack, and the window shows a message instead of going blank (Vitest test).
- [ ] #4 `window.onerror`, `unhandledrejection` and `console.error` each produce a log record (Vitest tests with the plugin's JS API mocked).
- [ ] #5 The log files rotate by size and the number kept is bounded (configuration asserted in a Rust or JS test).
- [ ] #6 No record contains the control-service token (test with a known token value).
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass, and `cargo test` passes in `desktop-app/src-tauri`.
<!-- AC:END -->
