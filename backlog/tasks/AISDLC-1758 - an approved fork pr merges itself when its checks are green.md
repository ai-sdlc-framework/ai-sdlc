---
id: AISDLC-1758
title: 'feat(pipeline-cli): a fork PR a maintainer approved merges when its checks are green'
status: To Do
assignee: []
created_date: '2026-12-25'
labels:
  - contributors
  - governance
  - pipeline-cli
priority: high
dependencies: []
references:
  - pipeline-cli/src/governance/merge-if-eligible.ts
  - pipeline-cli/src/cli/merge-if-eligible.ts
  - pipeline-cli/src/hierarchy/land-eligible.ts
  - .github/workflows/verdict-writer.yml
  - pipeline-cli/src/hierarchy/reconcile.ts
  - ai-sdlc-plugin/hooks/enforce-blocked-actions.js
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: "fork PRs are never agent-merged" protects against merging code no maintainer accepted; a maintainer's approval of the exact head gives that. 2. Deleted: the manual merge and the manual re-run of the gate. 3. Simplified: the signal is GitHub's own Approve button. 4. Accelerated: the PR lands when the last check turns green. 5. Automated: the merge only, never the approval.

**Problem.** `evaluatePrTrust` refuses every fork PR. On 2026-12-25 the operator approved PR 3996 on GitHub and nothing changed. The contributor's own PR must be the one that lands, not a copy.

**Change.** Add the source kind `fork` to `cli-merge-if-eligible`. It is eligible only when all of these are read from GitHub and hold:

- the PR is from a fork, is open, is not a draft, and its base is `main`;
- the latest review of an account on `mergeAuthors` is APPROVED, and its `commit_id` is the current head; a later CHANGES_REQUESTED or a dismissal by any account on `mergeAuthors` refuses;
- `ai-sdlc/pr-ready` is green on that head, and an approving clean-room verdict record exists for it. Read the record itself: the gate skips the verdict check for a docs-only PR, so green alone does not prove a review;
- no path in the gate's `protectedPaths` is changed.

The merge names the approved head (`--match-head-commit`, as today), so a push in between cannot land. A fork PR is never armed: a later request for changes does not disarm a PR, so it is merged directly once everything is green. A new push needs a new approval. Every other source kind keeps refusing fork PRs. The dispatch reconciler, which skips forks today (`reconcile.ts`), evaluates open fork PRs on its normal pass and merges the eligible ones; `governance.allowMerge` applies unchanged. `verdict-writer.yml` only writes the ref and nothing evaluates the PR gate again. After writing it, re-run the failed gate jobs of that head (`actions: write` in that workflow only) and handle a gate that is still running.

**Forged approval.** Agent sessions use the operator's GitHub login, the only one on `mergeAuthors`. The plugin's PreToolUse hook must refuse, from an agent session, an approving PR review (`gh pr review --approve`, and the REST and GraphQL forms) and an approval of a pending deployment. This ships in the same PR as the new source kind, never after it. State in the docs that the hook covers sessions with the plugin loaded and nothing else.

## Acceptance Criteria

- [ ] #1 A fork PR approved on its current head by an account on `mergeAuthors`, with green required checks, is merged by `--source-kind fork`; `--arm` with this kind is refused.
- [ ] #2 It is refused, with the reason named, when: there is no approval; the approval is on an older head; the approver is not on the list; no clean-room verdict exists for the head, docs-only PRs included; a later review by a listed account asks for changes; a protected path changed; the author approved their own PR; or GitHub cannot be read.
- [ ] #3 A push after the evaluation cannot be merged by it (test).
- [ ] #4 Every other source kind still refuses a fork PR.
- [ ] #5 The reconciler lands an eligible fork PR without a message from a person, and reports one that waits for approval to the planner once.
- [ ] #6 After a clean-room verdict arrives, `ai-sdlc/pr-ready` is evaluated again with no manual re-run, also when the gate was still running at that moment.
- [ ] #7 The merged commit keeps the contributor as its author.
- [ ] #8 The hook refuses each form of an approving review and of a deployment approval from an agent session, and still allows a comment or a request for changes (test).
- [ ] #9 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Decision.** DEC-0659, answered `capped-auto-review` by the operator on 2026-12-25. This loosens the fork merge rule on purpose, only as described here.
- **Related.** AISDLC-1757 (review budget), AISDLC-1759 (status for contributors).
- **Knowledge store.** `cli-context query "fork pull request merge policy"`.
