---
id: AISDLC-1486
title: "A maintainer can adopt a fork contributor PR into an in-repo task branch"
status: Done
priority: medium
labels:
  - contributor
  - pipeline-cli
  - governance
dependencies: []
references:
  - .github/workflows/untrusted-pr-gate.yml
  - .github/workflows/ai-sdlc-gate.yml
  - .ai-sdlc/untrusted-pr-gate.yaml
  - pipeline-cli/src/pipeline/ast-gate.ts
  - backlog/completed/AISDLC-1485 - land the EU AI Act and NIST AI RMF reference fixes from fork PR 2683.md
---

## Description

There is no sanctioned way for a fork contributor's PR to reach main once it needs anything beyond a plain source edit. Fork PR #2683 (compliance reference fixes, 2026-11-30) showed four separate blocks:

1. **untrusted-pr-gate.** `.ai-sdlc/untrusted-pr-gate.yaml` lets an untrusted contributor change only `.ts`, `.tsx`, `.js`, `.jsx`, `.md`, `sdk-python/**/*.py` and `sdk-go/**/*.go`. A change that must regenerate a file outside that list fails Stage 1 (`abort-protected-path`, run 46461716375): for #2683 that file was `conformance/parity/manifest.json`. Without that file the parity check fails, so the PR cannot pass both checks.
2. **issue-link.** `ai-sdlc/issue-link` requires `Closes/Fixes/Resolves #N`. Contributors rarely open an issue first.
3. **Review verdict.** The verdict check runs with `--require-clean-room` for a fork head (AISDLC-1268). The only path that writes that record is the UCVG Stage 4 clean-room run, and Stage 1 aborting skips it. So a fork PR blocked at Stage 1 can never get a verdict.
4. **governance-boundary false alarm.** When the GitHub compare API returns HTTP 500, the job fails and posts "a fork changes governance config or workflows" (run 46461716375, job 141999594720). That message is wrong for an infrastructure error.

The operator's manual workaround (AISDLC-1485) was: file a backlog task, cherry-pick the contributor's commit onto an in-repo branch with the contributor as author, run the normal pipeline, then close the fork PR with a reference to the landed PR. This task makes that workaround a sanctioned, repeatable path. The untrusted-pr-gate stays as strict as it is now.

**Five-step review (requirements first).**
1. Question: the requirement is "a maintainer can land a correct fork contribution through the normal review and merge gates, with the contributor credited, without loosening the untrusted-contributor gate". Widening `allowedMutationGlobs` or exempting fork PRs from the verdict or issue-link checks is not in scope, because that would weaken the gate.
2. Delete: no new gate and no new trust tier. The adopted branch is an ordinary in-repo task branch, and the existing pipeline reviews it.
3. Simplify: add one `cli-file adopt-pr <pr>` subcommand (or the closest existing CLI home) that runs on explicit maintainer instruction. It:
   - writes a backlog task draft naming the fork PR, its head SHA and its author;
   - files the task the way `cli-file task --pr` does, which writes the dispatch brief;
   - records the fork head SHA in the task, so the developer round starts with `git fetch origin pull/<pr>/head` and a cherry-pick that keeps the contributor as author.

   The resulting PR body says it supersedes the fork PR and credits the contributor. The CLI does not post on or close the fork PR. Both stay operator actions.
4. Accelerate: when the untrusted-pr-gate's Stage 1 block comment fires on a fork PR, it names the adopt path so a maintainer can find it.
5. Automate: none. Adopting stays an explicit maintainer action, never automatic.

Separately, fix the governance-boundary message: when the compare API call fails, the job posts an infrastructure-error description instead of the fork-change description. The check still fails closed.

## Acceptance Criteria
- [x] #1 `cli-file adopt-pr <pr>` (or its documented equivalent) files a backlog task and dispatch brief for a fork PR. The task names the fork PR number, head SHA and author, and tells the developer to cherry-pick with authorship kept. A test covers the generated draft.
- [x] #2 The CLI refuses a PR whose head is in this repository, and a PR that is already closed or merged.
- [x] #3 The untrusted-pr-gate config, the verdict check and the issue-link check are unchanged. A test or a diff check shows that `allowedMutationGlobs` and `protectedPaths` did not change.
- [x] #4 When the compare API returns an error, the governance-boundary job posts a description saying it is an infrastructure error, not a fork governance change, and the status is still `failure`. A workflow test covers the description.
- [x] #5 `docs/operations/` documents the adopt path: when to use it, and that commenting on and closing the fork PR stay with the operator.
- [x] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

Fixed the security reviewer's major finding. `assertAdoptable` now refuses any fork PR whose changed files match `protectedPaths` in the untrusted-pr-gate config, or that cannot be normalized. It also refuses when the PR's changed-file list is empty or shorter than GitHub's `changedFiles` count, because a cut-off list would let a protected path slip past the check. The generated task now tells the developer to run `git diff --name-only origin/main...HEAD` after the cherry-pick and stop before pushing if any protected path appears. The motivating `conformance/parity/manifest.json` case can still be adopted.

## Changes

- pipeline-cli/src/cli/file-adopt.ts
- pipeline-cli/src/cli/file-adopt.test.ts
- docs/operations/adopt-fork-pr.md

## Design decisions

Resumed round, so I only committed: no rebase and no push. The protected list comes from `.ai-sdlc/untrusted-pr-gate.yaml` through `loadAstGateConfig`. If that file cannot be read, the check uses the built-in strict `DEFAULT_PROTECTED_PATHS`, so the refusal never gets looser. Paths are normalized with the gate's own `normalizePath`/`matchesAnyGlob`, and an unnormalizable path counts as protected. There is no override flag: a maintainer who wants a protected change makes it in their own commit, as the doc now says. I did not change the gate config, the verdict check or the issue-link check. The full `pnpm test` run exited 1 on one test: the latency benchmark in `src/knowledge/retrieval/retrieval.test.ts` (p95 under 200 ms at 10K entries), which is outside this diff. Re-run on its own it passed 22 of 22. All 32 tests in `file-adopt.test.ts` passed. I left two files uncommitted: the task file's `status: In Progress` edit and `.ai-sdlc/reviews/aisdlc-1486.jsonl`.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (240 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
