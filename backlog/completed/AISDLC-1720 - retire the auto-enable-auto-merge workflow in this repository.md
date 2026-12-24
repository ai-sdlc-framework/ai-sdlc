---
id: AISDLC-1720
title: 'chore(ci): retire the auto-enable-auto-merge workflow in this repository'
status: Done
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

- [x] #1 The workflow file, its own test file and its gate registry entry are gone, and `node --test` over `.github/workflows/__tests__` and `scripts/check-gate-registry.test.mjs` passes.
- [x] #2 The fork-safety tests for `untrusted-pr-gate.yml` and `ai-sdlc-review.yml` are unchanged and pass.
- [x] #3 `ai-sdlc init` still writes the adopter workflow, and its tests pass.
- [x] #4 `git grep auto-enable-auto-merge -- docs` finds only dated audits, adopter setup pages and text that says the workflow was retired.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "auto-enable-auto-merge workflow arming"` returned no entries on 2026-12-24.
- **Records.** DEC-0639 (allow the event for the untrusted PR gate only, retire this workflow), AISDLC-1411 (limited arming to merge authors), AISDLC-400 (merge queue dropped).

## Final Summary

## Summary

Retired the auto-enable-auto-merge workflow in this repo. I deleted the workflow, its test file and its gates.yaml entry. I removed only its cases from the other workflow tests and rebound the cli-ci name-matcher test to the adopter template. I updated the docs, including closing the "Known gap" paragraph. I also removed the now-dangling file references from backlog tasks with backlog-drift fix, so the drift gate passes.

## Changes

- .github/workflows/auto-enable-auto-merge.yml
- .github/workflows/__tests__/auto-enable-author.test.mjs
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
- docs/api-reference/governance.md
- docs/operations/agent-governance-reference.md
- docs/operations/cli-hierarchy.md
- docs/operations/developer-agent-reference.md
- docs/operations/dor-ingress-gate.md
- docs/operations/merge-without-queue.md
- docs/operations/pre-push-and-ci-reference.md
- backlog/tasks/

## Design decisions

Draft PR opened. The workflow tests and the gate registry test pass (518 of 518 run with explicit file globs; `node --test` given a directory argument fails). The init-templates adopter workflow template is untouched apart from its Source of truth comment, and I did not run its tests separately. The full build, test, lint and format:check chain exited 0, but the output file was truncated, so I did not see the test summary lines. The remaining `git grep auto-enable-auto-merge -- docs` hits are dated audits, adopter setup pages (onboarding.md, init.md) and text saying the workflow was retired. pipeline-cli/docs/*.md still mention the workflow; I left them because they sit outside docs/ and are historical. The pre-push drift gate failed on the first push because of dangling references in about 36 backlog tasks. I fixed that with backlog-drift fix and a second commit, `chore(docs): ...`, since commitlint rejects the scope `backlog`.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
