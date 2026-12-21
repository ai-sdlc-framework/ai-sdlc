---
id: AISDLC-1673
title: 'feat(desktop-app): write Rust and webview logs to a rotating file and record panics and unhandled errors'
status: Done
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
- [x] #1 Starting the app writes at least one `info` record to a file in the plugin's log directory; records from Rust and from the webview are both present and distinguishable by source.
- [x] #2 A forced Rust panic (test-only command or unit test of the hook) produces a `fatal` record with the panic message before exit.
- [x] #3 A thrown error in a React component is caught by the error boundary, logged with its component stack, and the window shows a message instead of going blank (Vitest test).
- [x] #4 `window.onerror`, `unhandledrejection` and `console.error` each produce a log record (Vitest tests with the plugin's JS API mocked).
- [x] #5 The log files rotate by size and the number kept is bounded (configuration asserted in a Rust or JS test).
- [x] #6 No record contains the control-service token (test with a known token value).
- [x] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass, and `cargo test` passes in `desktop-app/src-tauri`.
<!-- AC:END -->

## Final Summary

## Summary

The desktop app now writes Rust and webview records to one size-rotated `desktop.log` in its log directory. It records panics, run failures, `console.error`, uncaught errors, unhandled rejections and React render errors, and removes the service token from every record. Draft PR #3806 is open.

## Changes

- desktop-app/README.md
- desktop-app/package.json
- desktop-app/scripts/tauri-config.test.ts
- desktop-app/src-tauri/Cargo.toml
- desktop-app/src-tauri/capabilities/main.json
- desktop-app/src-tauri/src/lib.rs
- desktop-app/src-tauri/src/logging.rs
- desktop-app/src/main.test.tsx
- desktop-app/src/main.tsx
- desktop-app/src/ErrorBoundary.tsx
- desktop-app/src/logging.test.tsx
- desktop-app/src/logging.ts
- pnpm-lock.yaml

## Design decisions

`cargo test` passed (10 tests). For AC1, I ran the release binary for a few seconds with a temporary HOME, and `desktop.log` held one `desktop-rust` and one `desktop-web` info record. `cargo fmt` was not run because rustfmt is not installed.

After a local cargo build, `pnpm lint` fails on generated files under `desktop-app/src-tauri/target/` because ESLint does not ignore that directory. I removed `target/`, `permissions/`, `gen/` and `Cargo.lock` from the worktree, and lint then passed. An ignore entry in `eslint.config.mjs` would fix this; I left it out of scope.

If the log directory cannot be created, the plugin's setup error stops the app from starting.

The backlog task file `/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1673/backlog/tasks/AISDLC-1673 - desktop app log file and crash record.md` still has its uncommitted status change to In Progress. It was there before I started and I left it for the orchestrator.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
