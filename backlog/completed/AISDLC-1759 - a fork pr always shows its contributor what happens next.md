---
id: AISDLC-1759
title: 'feat(pipeline-cli): a fork PR always says what happens next and who it waits for'
status: Done
assignee: []
created_date: '2026-12-25'
labels:
  - contributors
  - docs
  - pipeline-cli
priority: high
dependencies:
  - AISDLC-1757
  - AISDLC-1758
references:
  - .github/workflows/untrusted-pr-gate.yml
  - CONTRIBUTING.md
  - docs/operations/untrusted-pr-gate.md
  - docs/operations/adopt-fork-pr.md
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: contributors need to know the next step, not the names of our stages. 2. Deleted: the separate failure comments. 3. Simplified: one comment per PR, updated in place. 4. Accelerated: a waiting PR is noticed within a day. 5. Automated: the comment and the alarm.

**Problem.** A fork PR that waits for a maintainer shows a red failure and a comment that names internal stages. `CONTRIBUTING.md` does not describe how a fork PR lands.

**Change.**

- One comment per fork PR, updated in place, in plain words: what passed, what happens next, and who it waits for (us or the contributor). It lists review findings that need a change. It replaces the watchdog comment and the protected-path comment.
- `ai-sdlc/untrusted-pr-gate` is pending, not failed, while a PR waits for the review to start or finish; after a passing review it is green and the comment says that a maintainer's approval is next. `ai-sdlc/pr-ready` stays red until the verdict exists, because a job result cannot be pending; the comment says that this is expected.
- `CONTRIBUTING.md` gets a short section "How your pull request lands": open it, automatic checks and review, one maintainer approval, automatic merge; what a fork PR may not change; who fixes a conflict.
- The watchdog reports a fork PR that has waited on us for more than 24 hours, and a review that waits because a limit was reached.
- `docs/operations/untrusted-pr-gate.md` and `adopt-fork-pr.md` describe the new path; adopting becomes the exception for a PR that needs a protected file, and only with the operator's word.

## Acceptance Criteria

- [x] #1 Each state (checks running, review running, limit reached, findings, waiting for approval, conflict, merged) produces one plain sentence that names who acts next (test per state).
- [x] #2 A PR never has more than one such comment.
- [x] #3 While the PR waits for the review, `ai-sdlc/untrusted-pr-gate` is pending and the comment explains a red `ai-sdlc/pr-ready`.
- [x] #4 The watchdog reports a fork PR waiting on us for more than 24 hours, once per PR and state. The reconciler updates the comment after an approval, since an approval starts no workflow.
- [x] #5 Text from the PR or from a reviewer is inserted as plain text; a mention or a link in it does not become active (test).
- [x] #6 `CONTRIBUTING.md` has the section, and both operations pages match the shipped behaviour.
- [x] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Decision.** DEC-0659, answered `capped-auto-review` by the operator on 2026-12-25.
- **Knowledge store.** `cli-context query "contributor pull request status comment"`.

## Final Summary

## Summary

Fixed all three round 1 findings on the fork PR status comment. A failing status-comment job no longer fails the gate run, failed sandbox tests and minor-only refusals are now reported to the contributor, and a passed review waiting on the verdict record stays at waiting for approval.

## Changes

- .github/workflows/__tests__/untrusted-pr-gate.test.mjs
- .github/workflows/untrusted-pr-gate.yml
- docs/operations/untrusted-pr-gate.md
- pipeline-cli/src/cli/ucvg.ts
- pipeline-cli/src/governance/fork-status.test.ts
- pipeline-cli/src/governance/fork-status.ts
- pipeline-cli/src/hierarchy/fork-watch.test.ts
- pipeline-cli/src/hierarchy/fork-watch.ts
- pipeline-cli/src/pipeline/report-validator.ts

## Design decisions

Resumed round: committed only, not rebased or pushed. The full build, test and lint chain passed; format:check flagged only fork-watch.test.ts, which I formatted, then re-ran format:check, eslint on that file and the two fork test files, all clean. (1) The status-comment job now has continue-on-error: true. (2) The report schema gained an optional differentialTest.sandboxError, because without it a sandbox error looked the same as failed tests; a sandbox error still reads as our fault. (3) With the gate successful, a failed or pending ai-sdlc/pr-ready counts as checks-failed or checks-running only if a check other than the verdict check and the UCVG jobs failed or is running. Left uncommitted in the worktree: the backlog task status change to In Progress and .ai-sdlc/reviews/aisdlc-1759.jsonl, neither of which I made.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (28976 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
