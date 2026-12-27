---
id: AISDLC-1806
title: 'fix(pipeline-cli): brief --notify accepts a safe Windows path'
status: To Do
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

- [ ] #1 `C:/repo/briefs/demo.md` with working directory `C:/repo` gives `briefs/demo.md` under Windows path rules (test).
- [ ] #2 A path on another drive, and a path with a character outside the allowlist, are still refused under Windows path rules (tests).
- [ ] #3 On POSIX a file name that contains a backslash is still refused (test).
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** GitHub issue #3626, reported by a user on Windows. The operator approved native Windows support for the hierarchy on 2026-12-25 and named this issue.
- **Related.** GitHub issues #3607 and #3613.
