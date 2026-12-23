---
id: AISDLC-1699
title: "fix(ci): desktop release job installs only the desktop app packages"
status: Done
priority: high
labels:
  - bug
  - ci
  - release
dependencies: []
references:
  - .github/workflows/release.yml
---

## Description

The Windows job of `desktop-bundle` in `release.yml` failed for `desktop-app-v0.3.0` (Release run 51388381852, step `pnpm install --frozen-lockfile`). `desktop-publish` needs all four bundles, so the release has no install files while one platform fails.

The job installs all 15 workspace projects. One of them brings in `better-sqlite3@13.2.0`, whose install step ran `node-gyp rebuild`. The runner image is `windows-2025-vs2026`, and the node-gyp 11.5.0 bundled with pnpm 10.34.9 reported `unknown version "undefined" found at "C:\Program Files\Microsoft Visual Studio\18\Enterprise"` and then `Could not find any Visual Studio installation to use`. The tool does not recognize the installed Visual Studio, so a rerun is expected to fail the same way.

The desktop app does not use `better-sqlite3`. In a clean clone of a5e670bdf on macOS, `pnpm install --frozen-lockfile --filter '@ai-sdlc/desktop-app...'` installed 2 of 15 projects without `better-sqlite3`, and the builds of `@ai-sdlc/control-contract` and `@ai-sdlc/desktop-app` passed. The Tauri bundle and Windows were not tested.

Both macOS bundles of the same run were cancelled for a different reason: no hosted runner picked them up (`The job was not acquired by Runner of type hosted even after multiple attempts`, jobs 158777524562 and 158777524716). That is a runner shortage, handled by a rerun, and is out of scope here.

## Context

- Knowledge store: not queried for this topic.
- Evidence: job log of Release run 51388381852, job 158777524715; the clean-clone check above, 2026-12-23.

**Five-step review (requirements first).** 1. Requirement questioned: the bundle needs the app and its workspace dependencies, not all projects. 2. Delete: the install of the 13 unrelated projects, and with it the native build, goes away. 3. Simplify: one filter on the existing install line; no Visual Studio setup, node-gyp pin or runner pin. 4. Accelerate: each platform job installs less. 5. Automate: nothing new.

**Fix.** In the `desktop-bundle` job only, change the install step to `pnpm install --frozen-lockfile --filter '@ai-sdlc/desktop-app...'`.

## Acceptance Criteria

- [x] #1 The `desktop-bundle` job installs with the filter `@ai-sdlc/desktop-app...`; the other jobs of `release.yml` are unchanged.
- [x] #2 The PR body shows a clean-clone run of the filtered install that contains no `better-sqlite3`, followed by passing builds of the control contract and the desktop app.
- [x] #3 The PR body says that the Windows bundle is proven only by the next Release run with the `desktop_app_tag` input.
- [x] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

The desktop-bundle job now installs only `@ai-sdlc/desktop-app...`, committed earlier as 02ad1dbc7. The reported format:check failure came from main and was fixed by #3923, so this round needed no new commit.

## Changes

- .github/workflows/release.yml

## Design decisions

I re-ran build, test, lint and format:check on 02ad1dbc7 and all exited 0. I did not rebase or push in this round, and PR #3922 is still a draft. I replaced the PR body's stale Verification paragraph, which still said format:check failed, using the REST API because `gh pr edit` failed on the Projects (classic) deprecation. The clean-clone run for AC 2 was made from 2f66213eb on macOS, with the filtered install run by hand. The Windows bundle is proven only by the next Release run with the `desktop_app_tag` input. The worktree has one uncommitted change that I left alone: the status of `/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1699/backlog/tasks/AISDLC-1699 - desktop release job installs only the desktop app packages.md` went from To Do to In Progress.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
