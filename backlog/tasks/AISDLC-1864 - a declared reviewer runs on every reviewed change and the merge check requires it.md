---
id: AISDLC-1864
title: 'feat(pipeline-cli): a declared reviewer runs on every reviewed change and the merge check requires it'
status: To Do
assignee: []
created_date: '2026-12-28'
labels:
  - pipeline-cli
  - plugin
  - review
  - rfc-0038
priority: medium
dependencies:
  - AISDLC-1863
assumes:
  - RFC-0038
references:
  - spec/rfcs/RFC-0038-adopter-defined-reviewer-extension-point.md
  - pipeline-cli/src/types.ts
  - pipeline-cli/src/steps/07-build-review-prompts.ts
  - pipeline-cli/src/next-step/next-step.ts
  - pipeline-cli/src/next-step/review-prepare.ts
  - pipeline-cli/src/next-step/review-finalize.ts
  - pipeline-cli/src/next-step/resume-decision.ts
  - pipeline-cli/src/next-step/verdict-ref-push.ts
  - pipeline-cli/src/steps/08-aggregate-verdicts.ts
  - pipeline-cli/src/attestation/review-coverage.ts
  - pipeline-cli/src/attestation/verdict-check.ts
  - pipeline-cli/src/attestation/verdict-cli.ts
  - pipeline-cli/src/attestation/verdict-class.ts
  - pipeline-cli/src/incremental-review/review-rounds.ts
  - ai-sdlc-plugin/agents/agents.test.mjs
  - docs/operations/reviewer-set-flag.md
---

## Description

**Problem.** After AISDLC-1863 a project can declare a reviewer, but no run starts it and no merge check asks for it. DEC-0667 says that both parts ship together, because a declared reviewer that never ran would not be noticed.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the added reviewer must run and must be able to block. 2. Deleted: choosing it by classifier; with one added reviewer and no matching rule, it runs on every change that is reviewed. 3. Simplified: it joins the existing fan-out, aggregation and coverage predicate (`coverageMissing` already demands an unknown required name by name). 4. Accelerated: incremental review applies to it as to the others. 5. Automated: nothing new.

- **File check on every run.** `next-step` loads the registry from the base ref before the developer is started, and stops on any fault (DEC-0666).
- **Repair.** A broken base file must not block its own repair. The start check lets a task through when its `references` name `.ai-sdlc/reviewers.yaml`. Review and merge check then go on, with the built-in reviewers only, when the head version of the file is valid or removed; otherwise they stop and list the faults.
- **Spawn.** One plugin agent, `ai-sdlc-plugin/agents/project-reviewer.md` (new): model pinned, the read and report tools of `security-reviewer`, no Edit. Its prompt holds the base-branch text of the declared definition and the normal review prompt and JSON shape. It is reported under the declared `id`. The checkout's copy of the definition is never used, so a change cannot rewrite its own reviewer. Frontmatter of the definition does not grant tools or choose the model.
- **Blocking.** Same severity rule as a built-in reviewer. With `gating: false` its verdict is marked non-gating: it does not block, is not required, and its failure to run does not stop the round; its findings still appear in the run output.
- **Coverage.** A blocking entry read from the base ref is added to the required set wherever that set is derived for pipeline heads: the record draft, the resume and top-up path, the verdict push and the merge check. It is required also for test-only and docs-adjacent diffs.
- **Other paths.** Headless paths that do not start it produce records that the merge check refuses. Clean-room (fork) coverage is unchanged, and its merge check output names the declared reviewers that did not run.
- **Docs.** `docs/operations/project-reviewers.md` (new): the file, `check-config`, the limit of one, blocking and advisory, repair, fork PRs. Remove the "not used yet" line of `check-config`.

## Acceptance Criteria

- [ ] #1 Without the file, the reviewer set, the spawn instruction and the merge check are unchanged: existing tests pass without edits to their expectations.
- [ ] #2 With one entry, a reviewed change (also a docs-only one) spawns it with the base-branch definition; editing the definition in the branch does not change the prompt (test).
- [ ] #3 A major finding from it gives CHANGES_REQUESTED; with `gating: false` the same finding does not, and the finding is still reported (tests).
- [ ] #4 The merge check refuses a pipeline record that lacks an approval of a blocking entry, and accepts it with the approval (test).
- [ ] #5 A change that removes the entry is still held to the base-branch entry (test).
- [ ] #6 A broken base file stops an unrelated task before the developer starts; a task that repairs it reaches an accepted merge check; a change that leaves it broken is refused (tests).
- [ ] #7 A later round and a resume run the added reviewer again unless it holds an approval for the reviewed content (test).
- [ ] #8 A marker of the new agent type counts as a reviewer run for the independence tier (test).
- [ ] #9 The operations page exists and `docs/operations/reviewer-set-flag.md` links to it.
- [ ] #10 No run starts more than `REVIEW_FANOUT_CAP` reviewers, the added one included (test).
- [ ] #11 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Decisions.** DEC-0665, DEC-0666, DEC-0667; RFC-0038 sections 4.3 and 4.4.
- **Provisional.** The answers hold until Alexander Kline (Product owner, RFC author) reviews them.
- **Control.** This adds a required reviewer where a project declares one and removes none. The repair path applies only while the base file is broken, when no run could pass.
