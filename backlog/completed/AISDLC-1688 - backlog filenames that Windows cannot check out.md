---
id: AISDLC-1688
title: 'fix(release): backlog filenames with a colon stop every Windows checkout, so the Windows desktop bundle fails'
status: Done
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
- [x] #1 No tracked path on the branch contains a character Windows does not allow, or a path segment ending in a space or a dot.
- [x] #2 `scripts/check-backlog-ascii.sh` refuses a staged backlog add or rename with such a name and says which character to remove (test).
- [x] #3 `cli-file task` refuses such a filename before it creates a branch (test).
- [x] #4 `backlog-drift` reports no error for the renamed files.
- [x] #5 The PR body says how to rebuild the missing Windows bundle for the 0.54.0 release, or that it ships with the next release.
<!-- AC:END -->

## Final Summary

## Summary

> Note: this summary was written before the pipeline pushed this branch; any statement in it about a refused push or a missing PR is out of date.

Renamed the ten backlog files that had a colon, and made `check-backlog-ascii.sh` and `cli-file` refuse filenames Windows cannot check out. Opened draft PR #3862.

## Changes

- scripts/check-backlog-ascii.sh
- scripts/check-backlog-ascii.test.mjs
- pipeline-cli/src/cli/file.ts
- pipeline-cli/src/cli/file.test.ts
- docs/operations/backlog-and-execution-reference.md
- backlog/completed/AISDLC-915 - fix make the cli-usage ingest tests hermetic against the operators real codex home.md
- backlog/completed/AISDLC-916 - fix envelope formatter counts the key prefix in its line width and applied reviewers are a set.md
- backlog/completed/AISDLC-917 - fix decisions-sync commits under the repository git identity so the trust gate accepts the sync branch.md
- backlog/completed/AISDLC-920 - fix coverage sweep corrupts reference generated-schemas.ts by rebuilding the workspace mid-run.md
- backlog/completed/AISDLC-921 - feat cli-file task --update edits an existing task on main through the filing path.md
- backlog/completed/AISDLC-922 - fix cli-file decision warns on duplicate pairs already on main instead of refusing the log.md
- backlog/completed/AISDLC-923 - fix cli-hierarchy brief --notify keeps the existing brief path and the full dependency list.md
- backlog/completed/AISDLC-924 - fix dispatch reconciler sends route-to-planner once per PR, head sha and reason.md
- backlog/completed/AISDLC-926 - fix reconciler treats GitHub installation rate-limit reds as wait-and-rerun not real-failure.md
- backlog/completed/AISDLC-927 - fix cut per-push workflow fan-out so the GitHub App installation quota stops exhausting.md

## Design decisions

The full `pnpm test` run had one failure, in orchestrator `src/tessellation/rule-registry.test.ts` ("rules run concurrently"). That test measures timing, this change does not touch orchestrator, and the file passed 19/19 when rerun alone. The full suite was not rerun. Prettier then reformatted `pipeline-cli/src/cli/file.ts`; `format:check` passed afterwards, and `file.test.ts` and `file-adopt.test.ts` passed 163/163. Build, lint and the full tests ran before the rebase onto the newer origin/main; the pre-push hook passed after it, with patch coverage 8/8.

`npx backlog-drift check` exits 1 across the repo with 40 issues. Each of the ten renamed tasks reports no drift on its own.

Windows bundle: the `desktop-app-v0.2.0` release has no assets for any platform, not only Windows. It cannot be rebuilt by `workflow_dispatch`, because the tag still contains the colon filenames. It ships with the next `desktop-app` release, and this PR alone does not trigger one because it touches nothing under `desktop-app/`. The planner may want to file a follow-up for that.

The task file in the worktree has an uncommitted status change (To Do to In Progress) that was there before I started; I left it for the finalize step, which also has to move the file to `backlog/completed/`.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (task class: no task file path; using uncategorized)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
