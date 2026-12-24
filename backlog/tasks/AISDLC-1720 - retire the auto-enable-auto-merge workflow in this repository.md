---
id: AISDLC-1720
title: 'chore(ci): retire the auto-enable-auto-merge workflow in this repository'
status: In Progress
assignee: []
created_date: '2026-12-24'
labels:
  - ci
  - simplification
priority: medium
dependencies: []
references:
  - .github/workflows/__tests__/fork-pr-safety.test.mjs
  - .github/workflows/__tests__/load-discipline.test.mjs
  - .github/workflows/__tests__/no-new-pr-gate.test.mjs
  - .ai-sdlc/gates.yaml
  - scripts/check-gate-registry.test.mjs
  - scripts/check-adopter-facing-strings.test.mjs
  - pipeline-cli/src/cli/ci.ts
  - pipeline-cli/src/cli/ci.test.ts
  - pipeline-cli/src/cli/draft-pr-flow.test.ts
  - orchestrator/src/cli/commands/init-templates.ts
  - docs/operations/merge-without-queue.md
drift_log:
  - date: '2026-12-24'
    type: ref-deleted
    detail: >-
      Referenced file no longer exists:
      .github/workflows/auto-enable-auto-merge.yml
    resolution: flagged
  - date: '2026-12-24'
    type: ref-deleted
    detail: >-
      Referenced file no longer exists:
      .github/workflows/__tests__/auto-enable-author.test.mjs
    resolution: flagged
drift_checked: '2026-12-24'
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the workflow armed auto-merge when a PR opened. `cli-merge-if-eligible --arm` does that now and reads the merge gate, which the workflow never did (the "Known gap" in `docs/operations/merge-without-queue.md`). GitHub has blocked the workflow's `pull_request_target` trigger since 2026-12-02; every recent run ends in `startup_failure`, and more than 600 PRs merged without it. 2. Deleted: the workflow, its tests and its gate registry entry. 3. Simplified: one way to arm a PR. 4. Accelerated: one failed run fewer on every push. 5. Automated: none.

**Change.**

1. Delete `.github/workflows/auto-enable-auto-merge.yml` and `.github/workflows/__tests__/auto-enable-author.test.mjs`. In the other listed tests remove only the cases and list entries for this workflow; every fork-safety case for the other workflows stays.
2. `.ai-sdlc/gates.yaml`: remove the entry `workflow:auto-enable-auto-merge.yml`, and its line in `scripts/check-gate-registry.test.mjs`. This task names that file and that change.
3. `pipeline-cli/src/cli/ci.ts` matches runs by this workflow's name. Adopters may still have the workflow, so keep the matcher, and bind its test to the adopter template instead of the deleted file.
4. Update the documents under `docs/` that say the workflow arms PRs in this repository, including the "Known gap" paragraph, which is closed by this removal. Leave dated audits and RFC text as they are.

**Not in scope.** The adopter template in `orchestrator/src/cli/commands/init-templates.ts` stays, because GitHub's block does not apply to private repositories; only its "Source of truth" comment changes, since the file it names is gone. The secret `AI_SDLC_PAT` stays: `docs-source-bump.yml` uses it. The policy that lets `untrusted-pr-gate.yml` run is a GitHub setting made by the planner, not part of this task.

## Acceptance Criteria

- [ ] #1 The workflow file, its own test file and its gate registry entry are gone, and `node --test` over `.github/workflows/__tests__` and `scripts/check-gate-registry.test.mjs` passes.
- [ ] #2 The fork-safety tests for `untrusted-pr-gate.yml` and `ai-sdlc-review.yml` are unchanged and pass.
- [ ] #3 `ai-sdlc init` still writes the adopter workflow, and its tests pass.
- [ ] #4 `git grep auto-enable-auto-merge -- docs` finds only dated audits, adopter setup pages and text that says the workflow was retired.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "auto-enable-auto-merge workflow arming"` returned no entries on 2026-12-24.
- **Records.** DEC-0639 (allow the event for the untrusted PR gate only, retire this workflow), AISDLC-1411 (limited arming to merge authors), AISDLC-400 (merge queue dropped).
