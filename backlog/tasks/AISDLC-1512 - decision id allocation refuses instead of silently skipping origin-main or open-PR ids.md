---
id: AISDLC-1512
title: "Decision id allocation refuses when it cannot read origin/main or every open PR's files, instead of silently allocating an id already taken"
status: To Do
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

Which of these hit arcana is not yet known.

**Five-step review (requirements first).**
1. Question: the requirement is that an id is never issued when the allocator cannot see every durable id. Speed of `add` is not a requirement; correctness is.
2. Delete: the silent empty-set fallbacks in the allocation path (they may stay for read-only callers that only display).
3. Simplify: on allocation, a failed fetch, a failed or timed-out PR scan, more open PRs than the scan reads, or a PR whose file list hit the cap is a refusal naming the cause and the retry, not an empty set. For a PR whose file list is capped, read its files with `gh api repos/{slug}/pulls/{n}/files --paginate` (or read the PR head's events directory) rather than refusing, if that is simpler.
4. Accelerate: none.
5. Automate: Vitest for each failure shape (fetch fail, gh fail, timeout, capped PR, >200 PRs) and for a capped PR whose hidden file holds the current max id.

First step: reproduce against the arcana case if their transcript or `gh` log shows which source failed, and name it in the PR description.

Out of scope: a `cli-decisions renumber` command. The `answer --file` failures after the renumber are a result of the hand renumber (the opened event and ledger still carried DEC-0210); correct allocation removes the need for it. If the arcana planner still needs DEC-0212 repaired, that is a separate ask.

## Context

No knowledge entries matched (`cli-context query "decision id allocation"`). Related: AISDLC-719 (one file per event), AISDLC-1388 (`answer --file` finds the opened event on the filing branch), AISDLC-1500 (ledger on origin), AISDLC-1406 (open duplicates).

## Acceptance Criteria
- [ ] #1 `cli-decisions add` (and the escalate and batch-import paths that call `nextDecisionIdDurable`) refuses with a named cause when the fetch fails, the open-PR scan fails or times out, or more open PRs exist than were read.
- [ ] #2 A same-repository open PR whose file list is capped has its decision event ids read completely (paginated files or head tree), or allocation refuses.
- [ ] #3 Read-only callers keep working when offline; only allocation refuses.
- [ ] #4 Vitest covers each failure shape and a capped PR holding the max id.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
