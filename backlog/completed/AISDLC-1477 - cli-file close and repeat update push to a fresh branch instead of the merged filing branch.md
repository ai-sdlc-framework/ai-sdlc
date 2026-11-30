---
id: AISDLC-1477
title: "cli-file --close and a repeat --update push to a fresh branch instead of the merged filing branch"
status: Done
priority: medium
labels:
  - pipeline-cli
  - bug
dependencies: []
references:
  - pipeline-cli/src/cli/file.ts
  - pipeline-cli/src/hierarchy/filing-branches.ts
---

## Description

Reported by the ai-sdlc-enterprise planner (pipeline-cli 0.47.0, 2026-11-29): `cli-file task --close ENT-63 --reason "..." --pr` failed with `git push -u origin HEAD:refs/heads/ai-sdlc/file-ent-63 ... ! [rejected] (non-fast-forward)`. ENT-63 was filed by PR #217 (squash-merged, head `ai-sdlc/file-ent-63`, branch kept as policy requires). ENT-63 shipped in #247 but stays on the board as To Do because it cannot be closed.

Confirmed on main:
- `closeTask` (`pipeline-cli/src/cli/file.ts` ~700-702) publishes on `${FILE_BRANCH_PREFIX}${slug}` = `ai-sdlc/file-<id>`, the same branch the task's own filing PR used. Every task filed through `cli-file` already has that remote branch, so `--close` fails on every one of them once the filing PR has merged (squash leaves the remote branch's history off main, and `publish` does a plain fast-forward push).
- `fileTask --update` (~621) publishes on `ai-sdlc/update-<id>`, so a second update of the same task, after the first update PR merged, hits the same rejection.
- The open-PR guard in `closeTask` (~691) matches `ai-sdlc/(file|update)-<id>` with an optional `-` suffix.

**Five-step review (requirements first).**
1. Question: the requirement is "a close or a repeat update opens a new PR from a branch nobody else used". Reusing the filing branch is not required; DEC-0088 (same-branch rebuild) applies only to a filing PR that is still open, which close and a repeat update never are (close already refuses on an open PR).
2. Delete: nothing.
3. Simplify: `--close` publishes on a new `CLOSE_BRANCH_PREFIX = 'ai-sdlc/close-'` (`ai-sdlc/close-<id>`), added to `DOCS_BRANCH_PREFIXES` in `filing-branches.ts` so the reconciler's docs lane and `isFilingBranch` classify it as a filing PR. A close happens once per task. `--update` keeps `ai-sdlc/update-<id>` when that branch does not exist on origin; when it exists and has no open PR, it appends `-<n>` (the lowest free n), the same suffix shape the guard regex already accepts. The open-PR guard regex in `closeTask` adds `close`.
4. Accelerate: none.
5. Automate: tests below.

## Acceptance Criteria
- [x] #1 `cli-file task --close <id> --pr` on a task whose `ai-sdlc/file-<id>` branch exists on origin from a merged filing PR pushes `ai-sdlc/close-<id>` and opens the PR; `isFilingBranch('ai-sdlc/close-x')` is true and the reconciler's docs lane owns the PR.
- [x] #2 A second `cli-file task --update <path> --pr` after the first update PR merged (remote `ai-sdlc/update-<id>` exists, no open PR) pushes `ai-sdlc/update-<id>-2`; with no remote branch it still uses `ai-sdlc/update-<id>`.
- [x] #3 `--close` still refuses when an open PR's head is `ai-sdlc/close-<id>`, `ai-sdlc/file-<id>` or `ai-sdlc/update-<id>[-n]`.
- [x] #4 Vitest covers #1-#3 against a fixture remote; `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

cli-file task --close now pushes to ai-sdlc/close-&lt;id&gt; instead of the task's ai-sdlc/file-&lt;id&gt; branch, which a merged filing PR leaves on origin and which made every close fail as non-fast-forward. A repeat --update now takes the lowest free ai-sdlc/update-&lt;id&gt;-&lt;n&gt; when ai-sdlc/update-&lt;id&gt; is already on origin. The close prefix is now treated as a filing branch, so the reconciler's docs lane and the docs-lane merge path both handle close PRs.

## Changes

- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1477/pipeline-cli/src/cli/file.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1477/pipeline-cli/src/cli/file.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1477/pipeline-cli/src/hierarchy/filing-branches.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1477/pipeline-cli/src/hierarchy/filing-branches.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1477/pipeline-cli/src/hierarchy/reconcile.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1477/pipeline-cli/src/governance/merge-if-eligible.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1477/pipeline-cli/src/governance/merge-if-eligible.test.ts

## Design decisions

Beyond the files the task named, I also edited merge-if-eligible.ts. Its DOCS_LANE_HEAD_PREFIXES list is separate from DOCS_BRANCH_PREFIXES, so without ai-sdlc/close-* in it a close PR could no longer land through the docs lane once it left the ai-sdlc/file-* prefix. A new test checks that the merge list accepts every filing prefix. The ai-sdlc/update-&lt;id&gt;-&lt;n&gt; suffix is chosen only by whether the branch exists on origin (one git ls-remote --heads call). If that call fails, --update refuses rather than guessing a branch name. The PR is a draft and patch coverage is 29/29. The orchestrator's status edit to the AISDLC-1477 task file (To Do to In Progress) is still uncommitted in the worktree; I left it as I found it.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (task class: no task file path; using uncategorized)
- `pnpm lint` — passed (clock-discipline: OK (240 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
