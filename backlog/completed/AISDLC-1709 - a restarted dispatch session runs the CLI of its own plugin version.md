---
id: AISDLC-1709
title: 'A restarted dispatch session runs the CLI of its own plugin version, from its first call'
status: Done
assignee: []
created_date: '2026-12-24'
labels:
  - hierarchy
  - bug
dependencies: []
references:
  - ai-sdlc-plugin/hooks/hierarchy/dispatch.ts
  - ai-sdlc-plugin/hooks/hierarchy/executor.ts
  - pipeline-cli/src/hierarchy/up.ts
  - pipeline-cli/src/hierarchy/restart.ts
  - docs/operations/cli-hierarchy.md
priority: high
dispatchable: true
---

## Description

**Gap.** Two adopter projects reported or logged `cli-hierarchy status --json is unusable` with a Node module-not-found error after their dispatch session was restarted on 0.56.0 (2026-12-24). In one of them the tick still ran the 0.51.0 CLI after the restart, seen in the process list.

**Cause 1, the first call.** `dispatch.ts` sets `p.binDir` in `tick()` and in `runReenter()` only. `currentStatus()`, called by `refreshPane()` and `isPlannerSender()`, uses it without reading it. A call before the first tick falls back to the repository-relative `pipeline-cli/bin/`, which an adopter repository does not have.

**Cause 2, the stale record.** `<board>/handoff/cli-bin.json` is written in one place, `up.ts`. `restart` does not write it. In four adopter projects the record still names the 0.51.0 plugin cache, written between 2026-12-14 and 2026-12-16.

**Effect.** After a plugin update and a restart, the hooks module is the new version and the CLI it calls is the old one, with no warning. If the old cache version is removed, the calls fail.

## Context

`cli-context query "cli-bin.json plugin version restart"` returned no knowledge entry. Prior work: AISDLC-1358 (introduced the record), AISDLC-1466 (absolute paths) and AISDLC-1550 (reports the status failure).

## Fix

**Five-step review (requirements first).**
1. Requirement questioned: the module must run an installed CLI in a repository without `pipeline-cli/`. It stands. Nothing requires the hooks and the CLI to have different versions.
2. Deleted: the use of an unread `binDir`.
3. Simplified: one way to resolve the directory, used by every CLI call of the module; `up` and `restart` share one function that writes the record.
4. Accelerated: a plugin update takes effect with the restart; no second `up`.
5. Automated: tests cover the first call and the record after a restart.

## Acceptance Criteria

- [x] AC-1: a module test in a working directory without `pipeline-cli/`, with a `cli-bin.json` record, calls `refreshPane` and `isPlannerSender` before any tick, and both run the CLI from the recorded directory. It fails on the current code.
- [x] AC-2: `restart <name>` and `restart --all` write `cli-bin.json` with the directory of the CLI they run from, before the new session starts. A test starts from a record that names an older version.
- [x] AC-3: `up` and `restart` write the record through the same function, and a write failure logs a warning as it does today.
- [x] AC-4: with no record, the module still uses the repository-relative path (this repository).
- [x] AC-5: `docs/operations/cli-hierarchy.md` says that `up` and `restart` both record the directory.

## Final Summary

## Summary

The dispatch module now reads `cli-bin.json` before its first CLI call, not only in `tick()` and reenter. `up`, `restart <name>` and `restart --all` write the record through one function, so a restarted session calls the CLI of the plugin version it was restarted from. Draft PR #3954 is open.

## Changes

- ai-sdlc-plugin/hooks/hierarchy/dispatch.ts
- ai-sdlc-plugin/hooks/hierarchy/executor.ts
- ai-sdlc-plugin/mods/tests/hierarchy-cli-bin.test.ts
- pipeline-cli/src/hierarchy/up.ts
- pipeline-cli/src/hierarchy/restart.ts
- pipeline-cli/src/hierarchy/hierarchy.test.ts
- docs/operations/cli-hierarchy.md

## Design decisions

The task file under /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1709/backlog/tasks/ has an uncommitted status change (In Progress) that was there when I started. I left it out of the commit, so it still needs finalizing. `format:check` first failed on the new test file; I formatted it, then re-ran format:check and the mods tests, both clean. Build, test and lint ran before that formatting-only change and before the rebase onto origin/main. The new module test fails on the previous dispatch.ts. `backlog-drift check` exits 1; the lines I inspected were warnings about other, completed tasks. `HOOKS_MODULE_BUILD` is bumped to 8, so `status` will report already-running hosts as STALE until they are reloaded. `restart --all` writes the record only when it launches at least one session.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
