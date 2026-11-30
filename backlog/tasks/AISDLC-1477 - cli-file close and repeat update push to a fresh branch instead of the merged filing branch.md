---
id: AISDLC-1477
title: "cli-file --close and a repeat --update push to a fresh branch instead of the merged filing branch"
status: In Progress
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
- [ ] #1 `cli-file task --close <id> --pr` on a task whose `ai-sdlc/file-<id>` branch exists on origin from a merged filing PR pushes `ai-sdlc/close-<id>` and opens the PR; `isFilingBranch('ai-sdlc/close-x')` is true and the reconciler's docs lane owns the PR.
- [ ] #2 A second `cli-file task --update <path> --pr` after the first update PR merged (remote `ai-sdlc/update-<id>` exists, no open PR) pushes `ai-sdlc/update-<id>-2`; with no remote branch it still uses `ai-sdlc/update-<id>`.
- [ ] #3 `--close` still refuses when an open PR's head is `ai-sdlc/close-<id>`, `ai-sdlc/file-<id>` or `ai-sdlc/update-<id>[-n]`.
- [ ] #4 Vitest covers #1-#3 against a fixture remote; `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
