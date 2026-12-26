---
id: AISDLC-1777
title: 'fix(pipeline-cli): a rejected push is retried without a new developer round'
status: To Do
assignee: []
created_date: '2026-12-25'
labels:
  - pipeline-cli
  - bug
priority: medium
dependencies:
  - AISDLC-1776
references:
  - pipeline-cli/src/next-step/next-step.ts
  - pipeline-cli/src/next-step/resume-decision.ts
  - pipeline-cli/src/next-step/resume-decision.test.ts
  - pipeline-cli/src/steps/11-push-and-pr.ts
  - pipeline-cli/src/cli/index.ts
---

## Description

**Problem.** When the push at step 11 is rejected, the run ends as aborted. Starting it again on AISDLC-1740 ordered a new developer round and a full review, although the reviewed content had not changed. A push-only mode exists (AISDLC-821), but only when dispatch orders it.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a review stays valid while the reviewed content is the same. 2. Deleted: the repeated developer round and review. 3. Simplified: the existing push-only mode is used. 4. Accelerated: a retry takes minutes. 5. Automated: the resume decision picks it.

- **Resume.** After an abort at the push step, a new run goes straight to the push step when the approved verdict still matches the content of the branch, by the same content check the verdict record uses.
- **Changed content.** When the content differs, the run goes through development and review as today.
- **Existing PR.** The retry updates an open PR of the branch and does not try to create a second one.
- The gates of the push step all run again; none is skipped.

## Acceptance Criteria

- [ ] #1 A rejected push followed by a new run with unchanged content goes to the push step without a developer or review round (test).
- [ ] #2 With changed content the full round runs (test).
- [ ] #3 With an open PR the retry pushes and creates no PR (test).
- [ ] #4 A failing push gate stops the retry as it stops a first push (test).
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Proposed earlier by the planner and never filed; the operator approved filing it in the planner session on 2026-12-25, after a check of the code on main.
- **Related.** AISDLC-821, AISDLC-1016, AISDLC-1740.
