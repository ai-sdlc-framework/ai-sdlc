---
id: AISDLC-1486
title: "A maintainer can adopt a fork contributor PR into an in-repo task branch"
status: In Progress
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
- [ ] #1 `cli-file adopt-pr <pr>` (or its documented equivalent) files a backlog task and dispatch brief for a fork PR. The task names the fork PR number, head SHA and author, and tells the developer to cherry-pick with authorship kept. A test covers the generated draft.
- [ ] #2 The CLI refuses a PR whose head is in this repository, and a PR that is already closed or merged.
- [ ] #3 The untrusted-pr-gate config, the verdict check and the issue-link check are unchanged. A test or a diff check shows that `allowedMutationGlobs` and `protectedPaths` did not change.
- [ ] #4 When the compare API returns an error, the governance-boundary job posts a description saying it is an infrastructure error, not a fork governance change, and the status is still `failure`. A workflow test covers the description.
- [ ] #5 `docs/operations/` documents the adopt path: when to use it, and that commenting on and closing the fork PR stay with the operator.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
