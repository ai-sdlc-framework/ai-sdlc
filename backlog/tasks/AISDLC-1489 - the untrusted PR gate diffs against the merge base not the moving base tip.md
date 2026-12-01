---
id: AISDLC-1489
title: "The untrusted PR gate diffs against the merge base, not the moving base tip"
status: In Progress
priority: high
labels:
  - ci
  - security
  - untrusted-pr-gate
dependencies: []
references:
  - .github/workflows/untrusted-pr-gate.yml
  - .github/workflows/__tests__/untrusted-pr-gate.test.mjs
---

## Description

On 2026-12-01 the protected-path gate blocked contributor PR #2634 (Kiro runner) and labeled it `needs-maintainer-review`. It listed nine protected paths the contributor "modified": the DEC-0464 event and evidence files and six `.ai-sdlc/reviews/aisdlc-14xx.jsonl` ledgers. The PR touches none of them. `gh pr diff 2634 --name-only` lists 13 files, all docs and `orchestrator/src/runners/*`.

Cause: Stage 1 computes the changed files with `git -C pr-content diff "$PR_BASE_SHA".."$PR_HEAD_SHA" --name-only` (`untrusted-pr-gate.yml` line 237). `github.event.pull_request.base.sha` is the tip of `main` when the event fired, not the PR's merge base. Once `main` moves past the contributor's base, every file changed on `main` since then shows up as a file the contributor changed. Checked: the merge base of #2634 is `a5f3a08f`, which does not contain `DEC-0464.json`; the three-dot diff `origin/main...pr/2634` has 13 files, while the two-dot diff includes the three DEC-0464 files. The merge applies only the three-dot set, so the gate is checking files that will never be merged from the PR.

The step's comment says that because `pr-content` is a headless repository, "the only valid diff is base..head". `git diff A...B` needs no HEAD, only a computable merge base, and the fetch step already pulls full history for that reason (line 124).

Effect: any long-lived fork PR is blocked as a protected-path mutation as soon as `main` lands a decision record, review ledger or other protected file. A maintainer then has to review by hand, or carry the commit onto an in-repo branch (as was done for #2683).

**Five-step review (requirements first).**
1. Question: the requirement is "the gate blocks a fork PR that changes a protected path". The set that matters is what the merge would apply, which is the merge-base (three-dot) diff, the same set GitHub shows on the PR's Files tab. Nothing in the requirement asks for files changed on `main`.
2. Delete: delete the incorrect "only valid diff is base..head" comment.
3. Simplify: change line 237 to `git -C pr-content diff "$PR_BASE_SHA"..."$PR_HEAD_SHA" --name-only`. Keep the fail-closed branch: if the merge base cannot be computed, the diff fails and the step exits 1, as it does today.
4. Accelerate: check whether `cli-ucvg sandbox-run --base-sha "$PR_BASE_SHA"` (line 510) builds the same two-dot diff. If it does, pass it the merge base (`git merge-base`) or make it use three-dot as well, in the same PR.
5. Automate: add a workflow test that fails if the Stage 1 diff uses `..` between the base and head SHAs.

This narrows nothing the merge can apply. A file the contributor really changes is in the three-dot set; only files the PR does not change drop out. It is a correctness fix (class a).

## Acceptance Criteria

- [ ] #1 Stage 1 of `untrusted-pr-gate.yml` computes changed files with the three-dot (merge-base) diff, and the "only valid diff is base..head" comment is removed.
- [ ] #2 If the merge base cannot be computed, Stage 1 still fails closed (exit 1 with the existing error message).
- [ ] #3 `cli-ucvg sandbox-run` is checked for the same two-dot pattern and fixed in the same PR if it has it; the PR body states the finding either way.
- [ ] #4 `.github/workflows/__tests__/untrusted-pr-gate.test.mjs` has a test that fails when the Stage 1 diff uses a two-dot range between the base and head SHAs.
- [ ] #5 After merge, a re-run of the gate on #2634 (or any fork PR whose base is behind `main`) no longer lists files that only `main` changed.
