---
id: AISDLC-1579
title: 'cli-file pushes nothing without the pr flag and gains a check-only run'
status: To Do
assignee: []
created_date: '2026-12-13'
labels:
  - fix
  - pipeline-cli
  - filing
dependencies: []
references:
  - pipeline-cli/src/cli/file.ts
  - pipeline-cli/src/cli/file.test.ts
  - pipeline-cli/src/cli/decisions.ts
  - docs/operations/cli-hierarchy.md
priority: medium
---

## Description

Operator request 2026-12-13: file a fix task so that running the filing tool without its PR flag does not push.

**Observed.** On 2026-12-13 the planner ran `cli-file task <path>` without `--pr` on 21 drafts, expecting a validation run. Each run pushed a branch `ai-sdlc/file-aisdlc-15xx` with no PR. Twenty were repaired by hand (`cli-file rebase <id> --source <file>` and `gh pr create`). One stray branch, `ai-sdlc/file-aisdlc-1572`, burnt its task id and could be removed only by the operator, since no session may delete a branch.

**Cause.**

- `publish()` always pushes (`pipeline-cli/src/cli/file.ts:318-319`, `git push -u origin HEAD:refs/heads/<branch>`); nothing there reads the `pr` option. `fileTask` calls it at `file.ts:713`.
- `--pr` gates only `gh pr create`, the removal of the local branch (`file.ts:338-343`) and the auto-brief (`file.ts:740`). `removeSourceCopy` (`file.ts:748`) deletes the untracked source after the push even without `--pr`.
- There is no check-only flag. The help text reads "validate and file a backlog task", and `--pr` has no description (`file.ts:1437`, `file.ts:1451`).
- The checks are already separate: `validateTaskFile` (`file.ts:559-602`) runs the ASCII filename check, the id check against `origin/main`, `backlog-drift` and the DoR check.
- `cli-decisions add --file` without `--pr` is refused (`pipeline-cli/src/cli/decisions.ts:750`, `decisions.ts:1103`), but `answer --file` without `--pr` pushes a branch with no PR (`decisions.ts:2393-2397`).
- No caller in the plugin, pipeline-cli, scripts, workflows or docs runs `cli-file task` without `--pr`. Only tests do (`pr: false` in `pipeline-cli/src/cli/file.test.ts`).

**Fix.**

**Five-step review (requirements first).**

1. **Requirement questioned.** The requirement (AISDLC-878, AISDLC-1221) is that a filing reaches main through a PR on a `ai-sdlc/file-<id>` branch. A pushed branch with no PR serves no part of it, and no session can clean it up.
2. **Deleted.** The push-without-PR outcome, in every `cli-file` subcommand and in `cli-decisions answer --file`.
3. **Simplified.** One rule: no `--pr`, no push. The existing `validateTaskFile` becomes the check-only run; no new validation code.
4. **Accelerated.** A draft is validated in seconds with no worktree, no commit and no network write.
5. **Automated.** Nothing further; the refusal is the guard.

**Required behaviour.**

- `cli-file task <path> --check` runs `validateTaskFile` only and prints the result. It creates no worktree, branch or commit, pushes nothing and leaves the source file in place. It takes several paths in one run and exits 1 when any fails, naming each.
- `cli-file task`, `cli-file decision`, `cli-file rebase` and `cli-file adopt-pr` without `--pr` and without `--check` are refused before anything is written, with a message naming both flags. The same holds for `cli-decisions answer --file` without `--pr`.
- The help text describes `--pr` and `--check`.
- Tests that relied on `pr: false` to skip `gh pr create` use an injected dependency instead; no production path keeps a push without a PR.

## Acceptance Criteria

- [ ] #1 Before coding, confirm which `cli-file` subcommands reach `publish()` and list them in the PR body (the 2026-12-13 search verified `task` only).
- [ ] #2 A test runs `cli-file task <path>` without `--pr` or `--check` and shows exit 1, no git command run and the source file still present.
- [ ] #3 A test runs `--check` on a valid draft and on one failing each of the four checks, and shows no worktree, branch, commit or push.
- [ ] #4 A test runs `--check` on three paths with one failing and shows exit 1 naming the failing path.
- [ ] #5 A test shows `cli-decisions answer --file` without `--pr` refused before any push.
- [ ] #6 `cli-file --help` describes `--pr` and `--check`.
- [ ] #7 `docs/operations/cli-hierarchy.md` ("Filing") names `--check` as the validation run and states that nothing is pushed without `--pr`.

## Context

- **Knowledge store.** `cli-context query "cli-file"` and `cli-context query "cli-file task filing push branch without pr flag"` returned no entries on 2026-12-13.
- **Related records.** AISDLC-878 (docs lane for filing PRs), AISDLC-930 (auto-brief), AISDLC-1045 (correcting a filed task), AISDLC-1221 (local filing branch removed after the push). No open task or PR covers this.
- **Evidence.** Planner handoff of 2026-12-13 ("MISTAKE to know about"); filing PRs #3469 to #3488; remote branch `ai-sdlc/file-aisdlc-1572` at `a7b12724f`.
