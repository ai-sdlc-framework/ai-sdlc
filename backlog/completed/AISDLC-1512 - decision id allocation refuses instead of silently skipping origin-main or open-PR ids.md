---
id: AISDLC-1512
title: "Decision id allocation refuses when it cannot read origin/main or every open PR's files, instead of silently allocating an id already taken"
status: Done
priority: high
labels:
  - pipeline-cli
  - decisions
  - fix
dependencies: []
references:
  - pipeline-cli/src/decisions/remote-persist.ts
  - pipeline-cli/src/cli/decisions.ts
---

## Description

Reported by the arcana-website planner (2026-12-04): `cli-decisions add --file --pr` allocated DEC-0210 at about 16:37Z, but DEC-0210 and DEC-0211 had been on their origin/main since their PR #733 (a 317-file decision import, merge c0ceb8b6) merged at about 16:35Z. They renumbered to DEC-0212 by hand (their #788), after which `answer --file` failed ("no decision-opened event for DEC-0212 in events.jsonl") and wanted a local ledger copy.

The allocator is not missing the sources: `nextDecisionIdDurable` (`decisions/remote-persist.ts:~337-354`) takes the max over the local log, `origin/main`, the decisions-sync branch and open PRs (`openPrDecisionIds`, `~282-315`). The defect is that each remote source fails silently to an empty set, and then allocation goes ahead:
- `openPrDecisionIds` returns empty on any `gh` error, non-zero exit, unparsable output or the 10 s timeout (`gh pr list --limit 200 --json files` over a busy repo).
- `gh pr list --json files` returns a capped file list per PR, so a large decision PR like #733 (317 files) while open can hide its events past the cap.
- Only the first 200 open PRs are read.
- `remoteDecisionIds` calls `fetchRefs` without checking it succeeded, so a failed fetch reads a stale `origin/main`.

Arcana evidence (2026-12-04): #733 merged at 16:35:26Z; the allocation ran at 16:37:56Z; its `gh pr list ... --json files,isCrossRepository` exited 0 (their gh-calls.jsonl), so the open-PR scan worked but #733 was no longer open. So `origin/main` was stale: both sources missed DEC-0210. Code paths that leave it stale without an error:
- `remoteDecisionIds` calls `fetchRefs(ctx)` (`~198-222`) and ignores its boolean result, so a failed `git fetch origin main` reads the old `refs/remotes/origin/main`.
- `git fetch origin main` updates `refs/remotes/origin/main` only when the remote's fetch refspec maps it (not in a single-branch clone or a custom refspec); otherwise only FETCH_HEAD moves.
- Order race: the fetch runs before the open-PR scan, so a PR that merges between the two calls is in neither.

**Five-step review (requirements first).**
1. Question: the requirement is that an id is never issued when the allocator cannot see every durable id. Speed of `add` is not a requirement; correctness is.
2. Delete: the silent empty-set fallbacks in the allocation path (they may stay for read-only callers that only display).
3. Simplify: fetch with an explicit refspec (`+refs/heads/main:refs/remotes/origin/main`) and refuse when it fails; run the open-PR scan before the fetch so a PR merging in between is seen by the fetch; and on allocation, a failed fetch, a failed or timed-out PR scan, more open PRs than the scan reads, or a PR whose file list hit the cap is a refusal naming the cause and the retry, not an empty set. For a PR whose file list is capped, read its files with `gh api repos/{slug}/pulls/{n}/files --paginate` (or read the PR head's events directory) rather than refusing, if that is simpler.
4. Accelerate: none.
5. Automate: Vitest for each failure shape (fetch fail, gh fail, timeout, capped PR, >200 PRs) and for a capped PR whose hidden file holds the current max id.

First step: reproduce against the arcana case if their transcript or `gh` log shows which source failed, and name it in the PR description.

Out of scope: a `cli-decisions renumber` command. The `answer --file` failures after the renumber are a result of the hand renumber (the opened event and ledger still carried DEC-0210); correct allocation removes the need for it. If the arcana planner still needs DEC-0212 repaired, that is a separate ask.

## Context

No knowledge entries matched (`cli-context query "decision id allocation"`). Related: AISDLC-719 (one file per event), AISDLC-1388 (`answer --file` finds the opened event on the filing branch), AISDLC-1500 (ledger on origin), AISDLC-1406 (open duplicates).

## Acceptance Criteria
- [x] #1 `cli-decisions add` (and the escalate and batch-import paths that call `nextDecisionIdDurable`) refuses with a named cause when the fetch fails, the open-PR scan fails or times out, or more open PRs exist than were read.
- [x] #2 A same-repository open PR whose file list is capped has its decision event ids read completely (paginated files or head tree), or allocation refuses.
- [x] #3 Allocation fetches main with an explicit refspec, refuses when the fetch fails, and runs the open-PR scan before the fetch; Vitest covers a PR that merges between the scan and the fetch and a remote whose refspec does not map main.
- [x] #3b Read-only callers keep working when offline; only allocation refuses.
- [x] #4 Vitest covers each failure shape and a capped PR holding the max id.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

Decision id allocation now refuses with a named cause instead of silently allocating blind. It fetches main with an explicit refspec after the open-PR scan. It reads capped PR file lists through the paginated files API.

## Changes

- pipeline-cli/src/decisions/remote-persist.ts
- pipeline-cli/src/decisions/event-log-merge.test.ts
- pipeline-cli/src/decisions/remote-persist.test.ts
- pipeline-cli/src/cli/decisions-persist.test.ts
- backlog/tasks/AISDLC-1512 - decision id allocation refuses instead of silently skipping origin-main or open-PR ids.md

## Design decisions

I could not confirm from the arcana transcript which source failed. The PR description names the likely cause: origin/main was stale, either from an ignored fetch failure or from a bare `git fetch origin main` that does not update origin/main when the remote refspec does not map main. After the last test edit I ran the full suite once and it passed. Then I rebased onto origin/main and pushed without re-running it. Lint and format:check were run before the final rebase. The scan reads up to 1000 open PRs and refuses if it gets 1000 back. A capped PR is one whose file list reaches 100 entries. Allocation also refuses when the fetch of main fails, including on a remote with no main branch. The only allocation paths that stay lenient are repos with no `origin` and `AI_SDLC_DECISIONS_NO_REMOTE_PERSIST`. The CLI persistence test now puts a stub `gh` on PATH. Those tests call the CLI directly, so there is nowhere to inject a runner. The commit includes the harness's status change on the AISDLC-1512 task file (To Do to In Progress), which had to be committed before the rebase would run.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (task class: no task file path; using uncategorized)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
