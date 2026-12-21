---
id: AISDLC-1674
title: 'fix(pipeline-cli): resume runs the missing required reviewers when the verdict record is short'
status: In Progress
assignee: []
created_date: '2026-12-20'
labels:
  - fix
  - pipeline-cli
  - review
priority: high
dependencies: []
references:
  - pipeline-cli/src/next-step/resume-decision.ts
  - pipeline-cli/src/next-step/head-envelope.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: on resume, `decideResumeReview` in `pipeline-cli/src/next-step/resume-decision.ts` returns `unchanged` ("review-skipped: verdict record present") whenever `checkHeadVerdict` in `head-envelope.ts` finds a verdict ref for the head. It only checks that the ref exists (`git ls-remote origin <ref>`), not that the record holds every reviewer the merge gate requires. On PR #3790 (AISDLC-1659) the published record held only `correctness-reviewer`, CI required `security-reviewer` too, and every re-entry skipped review, so the PR can never pass (DEC-0559). The local verdict file also listed `security-reviewer` as approved with "Skipped by incremental review", which no record supports. 2. Deleted: the assumption that a present record is a complete one. 3. Simplified: on resume, compare the record's reviewers with the required set the gate computes for the PR's full diff (`requiredReviewerKind` from `attestation-core/review-scope-core.mjs`, the same function the gate uses). A record that covers the set keeps today's `unchanged` path. A record that is short goes to review with only the missing reviewers, and the reissued record replaces the old ref. 4. Accelerated: none. 5. Automated: none.

Never mark a reviewer approved in the local verdict file unless that reviewer ran on this head or a carried-forward record holds it.

## Context

- Knowledge store: `cli-context query "resume review skip verdict record reviewers"` returned no entries on 2026-12-20.
- DEC-0559 (option fix-skip) and PR #3790, task AISDLC-1659. After this lands, AISDLC-1659 is re-entered to get the missing security review.
- Not determined in DEC-0559: why the original record required only `correctness-reviewer`. Record what you find in the PR body; fix it here only if it is the same defect.

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 With a head verdict record holding only `correctness-reviewer` and a required set of `correctness-reviewer` and `security-reviewer`, `decideResumeReview` does not return `unchanged`; it returns a decision that runs `security-reviewer` only.
- [ ] #2 With a record that holds every required reviewer, `decideResumeReview` still returns `unchanged` (existing behaviour, regression test).
- [ ] #3 After the missing reviewers run, the reissued verdict record holds the earlier reviewers and the new ones, and replaces the ref for the head.
- [ ] #4 The local verdict file never lists a reviewer as approved ("Skipped by incremental review" or otherwise) unless it ran on the head or a carried-forward record holds it (unit test).
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
<!-- AC:END -->
