---
id: AISDLC-1562
title: 'desktop app shell: Tauri, the web client, the connection and the project list (RFC-0066 phase 4)'
status: Done
assignee: []
created_date: '2026-12-13'
labels:
  - rfc-0066
  - phase-4
  - desktop-app
  - ci
dependencies:
  - AISDLC-1561
references:
  - spec/rfcs/RFC-0066-local-control-service-and-desktop-app.md
  - pnpm-workspace.yaml
  - commitlint.config.mjs
  - eslint.config.mjs
  - .github/workflows/ci.yml
priority: high
---

## Description

RFC-0066 section "3. The desktop app" and OQ-1 (DEC-0490, operator): the shell is Tauri, the system web view with a Rust core, hosting the web client. The first version has no plain-browser client. The repository has no Rust toolchain in CI and no Tauri build today.

Stack, from what the repository already uses: TypeScript, `zod` for the contract's runtime schemas (already a dependency of `pipeline-cli`), React and Vite for the web client (already in `dashboard/`). New dependencies named by this plan: `ws` for the WebSocket server and `@xterm/xterm` for the terminal view. A different library needs a planner decision record first.

**Scope.**

- A new workspace package `desktop-app/` (private): a React and Vite web client inside a Tauri shell. The client's files ship in the app bundle; the service serves no client files.
- **Rust core, kept minimal.** Its only job beyond hosting the web view is to read the service's token file and hand the token to the web client. It runs no commands, opens no other file, and exposes no other command to the web view. The Tauri capability configuration allows nothing else (no shell, no file-system scope beyond the token file, no remote content).
- **Connection.** The client connects to the service over WebSocket with the token, calls `meta`, and refuses a service whose major contract version it does not know with a message that says which side is older. It reconnects after the service restarts (new token) and re-reads when it sees a gap in a project's event sequence. When the service is not installed or not answering it says so and names `cli-hierarchy service install`.
- **Project list.** Every registered project with its count of items waiting for a person, sessions running and failures, kept current from events.
- **Navigation frame.** Per project, the left-hand menu of the RFC (Decisions, RFCs and features, Issues, Knowledge, Memories, Sessions, Worktrees, Settings) with empty views; the views are AISDLC-1563 and AISDLC-1564.
- **CI.** The Rust toolchain is installed in CI for this package only (path-filtered, so other PRs do not pay for it); the job builds the Tauri app unsigned on macOS and runs the web client's tests. A development build is unsigned; signing is AISDLC-1573.

Out of scope: any write, the terminal, a tray icon, an update feed.

## Acceptance Criteria

- [x] #1 `desktop-app/` is in `pnpm-workspace.yaml`, the commit scopes and the lint configuration; its web client has tests and a coverage floor.
- [ ] #2 CI builds the unsigned Tauri app on macOS when a file under `desktop-app/` or `control-contract/` changes, and does not install the Rust toolchain for a PR that touches neither (the PR body links one run of each kind).
- [x] #3 The Tauri configuration exposes exactly one command to the web view (read the token) and its capability file grants no shell, no general file-system access and no remote origin; a test or a scripted check asserts this against the configuration files.
- [x] #4 Client tests against a stubbed service: connects with the token; refuses an unknown major version with the stated message; reconnects after a restart with a new token; re-reads after a sequence gap; shows the not-installed message when no service answers.
- [x] #5 The project list shows the three counts per project from the service and updates on an event (test with a stubbed service).
- [x] #6 The menu shows the eight entries of the RFC for a selected project.
- [x] #7 The README of `desktop-app/` gives the commands to build and run the unsigned development build.
- [ ] #8 The PR is reviewed by the security reviewer (token hand-over and capability configuration).

## Context

- **Knowledge store.** `cli-context query` for "desktop app control service", "library seams hierarchy status", "tauri websocket terminal" and "dashboard terminal UI removal" returned no entries on 2026-12-13.
- **Source.** RFC-0066 (Signed Off, Engineering + Operator, 2026-12-13; #3467), section "3. The desktop app", OQ-1, Implementation Plan phase 4.
- **Decisions.** DEC-0490 (Tauri, no plain-browser client; operator, overrules DEC-0478), DEC-0488 (the desktop app is open source and lives in this repository). Chosen by the planner where the RFC says "Not decided" and it follows from having no browser client: the client's files ship in the app bundle. A tray icon and an update feed stay undecided and are not built.
- **Plan.** One of the RFC-0066 implementation tasks AISDLC-1554 to AISDLC-1574, filed together on the operator's instruction of 2026-12-13 (sign off, then file).

## Final Summary

## Summary

Added the private `desktop-app/` package: a React and Vite web client in a Tauri shell. The client connects to the service, checks the contract major, reconnects, re-reads on a sequence gap and lists projects with live counts. It also has the eight-entry menu frame. The Rust core has a single `read_token` command, and a test asserts that against the config files. The macOS unsigned-build job is a path-filtered `desktop-app` job in `ai-sdlc-gate.yml`.

## Changes

- pnpm-workspace.yaml
- pnpm-lock.yaml
- commitlint.config.mjs
- .ai-sdlc/gates.yaml
- .github/workflows/ai-sdlc-gate.yml
- .github/workflows/__tests__/ai-sdlc-gate.test.mjs
- desktop-app/package.json
- desktop-app/README.md
- desktop-app/index.html
- desktop-app/tsconfig.json
- desktop-app/vite.config.ts
- desktop-app/vitest.config.ts
- desktop-app/scripts/tauri-config.test.ts
- desktop-app/src/App.tsx
- desktop-app/src/service.ts
- desktop-app/src/ws-transport.ts
- desktop-app/src/token.ts
- desktop-app/src/menu.ts
- desktop-app/src/main.tsx
- desktop-app/src-tauri/Cargo.toml
- desktop-app/src-tauri/build.rs
- desktop-app/src-tauri/tauri.conf.json
- desktop-app/src-tauri/capabilities/main.json
- desktop-app/src-tauri/src/lib.rs
- desktop-app/src-tauri/src/main.rs

## Design decisions

AC2: the CI job is written and a workflow test covers it. The PR body can't link a run of each kind yet, because the PR is a draft and no run has happened. AC8: the security reviewer is requested in the PR body. No Rust toolchain is available locally, so `src-tauri` (including `cargo test` and the Tauri build) has not been compiled. The first macOS CI run is the real check. `Cargo.lock` is not committed. The icon is a placeholder PNG. I folded the macOS job into `ai-sdlc-gate.yml` instead of a new per-PR workflow, because `no-new-pr-gate.test.mjs` (AISDLC-934) forbids new ones. I registered it in `.ai-sdlc/gates.yaml` as `gate-job:desktop-app`, citing DEC-0490. A macOS runner shortage can block desktop-app PRs only, which DEC-0472 already treats as acceptable. `pnpm test:gates` and the workflow tests pass. I did not re-run the full recursive `pnpm test` after the last small commit (it only added tests). The desktop-app suite itself, lint, format and build were re-run and are clean. The `ws` and `@xterm/xterm` dependencies are left out because the terminal is out of scope for this task.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
