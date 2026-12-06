---
id: AISDLC-1505
title: "List a PR's changed files with a local git diff pinned to the PR head, so PRs over 300 files are not refused fail-closed"
status: In Progress
priority: high
labels:
  - pipeline-cli
  - governance
  - fix
dependencies: []
references:
  - pipeline-cli/src/governance/merge-if-eligible.ts
  - pipeline-cli/src/governance/release-merge.ts
  - pipeline-cli/src/hierarchy/reconcile.ts
---

## Description

Reported by the arcana-website planner: their PR #733 (decision import, now 317 files) is refused fail-closed by `cli-merge-if-eligible` because GitHub's compare endpoint lists at most 300 files, so only a person can merge it. Same cap in three places:
- `governance/merge-if-eligible.ts:~505-545` (`COMPARE_FILES_CAP = 300`; returns null at the cap) and the refusal at `~1767-1771`.
- `governance/release-merge.ts:~566-569` and `~840`.
- `hierarchy/reconcile.ts:~419-420` (a list of 300+ is treated as a content change).

Failing closed on an incomplete list is correct; the defect is having no complete source.

**Five-step review (requirements first).**
1. Question: the requirement is a complete, trustworthy file list for the exact head being merged. The GitHub API is one source, not the requirement.
2. Delete: the hard dependency on the compare API's truncated list.
3. Simplify: when the API list hits the cap (or always, if simpler), fetch the PR's base and head SHAs into the local repo and run `git diff --name-status <merge-base>...<headSha>`; refuse if the fetched head SHA differs from the head being merged, or the fetch/diff fails (still fail-closed).
4. Accelerate: none.
5. Automate: Vitest with a 317-file fixture.

## Context

No knowledge entries matched (`cli-context query`). Related: arcana friction report item 10; the fail-closed rule in these files is deliberate and stays for real errors.

## Acceptance Criteria
- [ ] #1 A PR changing more than 300 files gets its full file list from a local `git diff --name-status` pinned to the PR's head SHA, in `merge-if-eligible`, `release-merge` and the reconciler's content check, through one shared helper.
- [ ] #2 Still fail-closed when the head SHA cannot be fetched, does not match the head being merged, or the diff errors; the refusal names which of these happened.
- [ ] #3 Renames and deletions are classified as before (both paths of a rename are checked against path rules).
- [ ] #4 Vitest: a 317-file PR whose files are all allowed passes the changed-files check; one disallowed file among 317 is still refused.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
