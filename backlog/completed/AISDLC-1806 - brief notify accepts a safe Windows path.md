---
id: AISDLC-1806
title: 'fix(pipeline-cli): brief --notify accepts a safe Windows path'
status: Done
assignee: []
created_date: '2026-12-26'
labels:
  - pipeline-cli
  - hierarchy
  - windows
  - bug
priority: medium
dependencies: []
references:
  - pipeline-cli/src/hierarchy/brief-notify.ts
---

## Description

**Problem.** GitHub issue #3626. On Windows `path.relative` returns backslashes. `briefMessage` in `brief-notify.ts` allows only letters, digits, `.`, `_`, `/` and `-`, so it refuses a safe path inside the checkout and the dispatch session is not told about the brief.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the character check protects the terminal and stays. 2. Deleted: nothing. 3. Simplified: one separator conversion, on the verified relative path only. 4. Accelerated: nothing. 5. Automated: nothing new.

- Convert the native separator to `/` only when the path is relative and inside the working directory. Keep the character check after it, unchanged.
- Make the path functions injectable, or use `path.win32` in the test, so the Windows case runs on every platform.

## Acceptance Criteria

- [x] #1 `C:/repo/briefs/demo.md` with working directory `C:/repo` gives `briefs/demo.md` under Windows path rules (test).
- [x] #2 A path on another drive, and a path with a character outside the allowlist, are still refused under Windows path rules (tests).
- [x] #3 On POSIX a file name that contains a backslash is still refused (test).
- [x] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** GitHub issue #3626, reported by a user on Windows. The operator approved native Windows support for the hierarchy on 2026-12-25 and named this issue.
- **Related.** GitHub issues #3607 and #3613.

## Final Summary

## Summary

`briefMessage` now turns the platform separator in the relative path into `/`, so a safe path inside the checkout is accepted under Windows path rules. POSIX behaviour is unchanged, and draft PR #4226 is open.

## Changes

- pipeline-cli/src/hierarchy/brief-notify.ts
- pipeline-cli/src/hierarchy/brief.test.ts

## Design decisions

The full build, test, lint and format check ran on the change before the rebase onto origin/main (which brought in AISDLC-1793); the pre-push patch-coverage gate passed afterwards at 4/4 lines.

The task file in /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1806/backlog/tasks/ already had an uncommitted status change (To Do to In Progress) when I started. I left it out of the commit, so the move to backlog/completed/ is not in the PR. The pre-push task-move step also reported 'AISDLC-1806 not found in backlog/tasks/' and skipped it.

The PR body says 'Refs #3626', not 'Closes', so merging will not close the issue.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (973 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
