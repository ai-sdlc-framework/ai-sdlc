---
id: AISDLC-1688
title: 'fix(release): backlog filenames with a colon stop every Windows checkout, so the Windows desktop bundle fails'
status: In Progress
assignee: []
created_date: '2026-12-22'
labels:
  - fix
  - release
  - desktop-app
priority: high
dependencies: []
references:
  - scripts/check-backlog-ascii.sh
  - pipeline-cli/src/cli/file.ts
  - .github/workflows/release.yml
---

## Description

In Release run 51146677280 (0.54.0, 2026-12-22) the job `Desktop bundle (Windows)` failed in `actions/checkout`: `error: invalid path 'backlog/completed/AISDLC-915 - fix: make the cli-usage ingest tests hermetic against the operators real codex home.md'`, git exit code 128. Windows does not allow `:` in a filename. Ten files on main have one, all in `backlog/completed/`: AISDLC-915, 916, 917, 920, 921, 922, 923, 924, 926 and 927.

**Five-step review (requirements first).** 1. Requirement questioned: the release publishes a Windows bundle, so the repository must check out on Windows; nothing needs a colon in a task filename. 2. Deleted: the colon from the ten filenames. 3. Simplified: extend the two existing filename checks (`scripts/check-backlog-ascii.sh` and the filename refusal in `pipeline-cli/src/cli/file.ts`) instead of adding a new gate. 4. Accelerated: a bad name is refused when the task is filed, not at release time. 5. Automated: none beyond those checks.

- Rename the ten files by dropping the colon; task ids, titles and contents stay unchanged. Fix inbound references in the same commit (none to the AISDLC-915 path were found on 2026-12-22; the other nine were not checked).
- Refuse the characters Windows does not allow (`< > : " \ | ? *`) and a name ending in a space or a dot, for added or renamed backlog files.

**Velocity impact.** Prevents a release artifact that cannot be built. Fires only on a backlog filename with such a character; the message names the character and the rename to make.

## Context

- Knowledge store: `cli-context query "windows checkout invalid path backlog filename"` on 2026-12-22 returned no matching entry.
- AISDLC-1590 (desktop bundles in the release workflow), AISDLC-92 (ASCII backlog filenames).

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 No tracked path on the branch contains a character Windows does not allow, or a path segment ending in a space or a dot.
- [ ] #2 `scripts/check-backlog-ascii.sh` refuses a staged backlog add or rename with such a name and says which character to remove (test).
- [ ] #3 `cli-file task` refuses such a filename before it creates a branch (test).
- [ ] #4 `backlog-drift` reports no error for the renamed files.
- [ ] #5 The PR body says how to rebuild the missing Windows bundle for the 0.54.0 release, or that it ships with the next release.
<!-- AC:END -->
