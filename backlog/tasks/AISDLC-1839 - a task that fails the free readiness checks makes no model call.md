---
id: AISDLC-1839
title: 'fix(pipeline-cli): a task that fails the free readiness checks makes no model call'
status: In Progress
assignee: []
created_date: '2026-12-28'
labels:
  - dor
  - pipeline-cli
priority: medium
dependencies: []
references:
  - pipeline-cli/src/dor/composite.ts
  - pipeline-cli/src/dor/composite.test.ts
  - pipeline-cli/src/dor/stage-b-pass-matrix.test.ts
  - spec/rfcs/RFC-0011-definition-of-ready-gate.md
---

## Description

**Problem.** RFC-0011 section 4.4 says that Stage B, the language model stage, runs only when Stage A passes, and that a Stage A failure ends the evaluation with no model call. The code does not do this. `evaluateIssueE2EInner` in `pipeline-cli/src/dor/composite.ts` runs the `dor.stage-b` judgment, and the subagent when a spawner is supplied, without looking at the Stage A result.

**Evidence.** Counted on 2026-12-28 in the local judgment logs: 45 of 484 paid `dor.stage-b` calls had a Stage A failure. The calls were cheap (mean about 0.00008 USD), but the subagent path has no result cache, so there each evaluation would be a paid call.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the requirement is RFC-0011 section 4.4, and it still holds, because a model answer cannot turn a Stage A failure into a pass. 2. Deleted: the model calls after a Stage A failure. 3. Simplified: one early return after Stage A, instead of guards in each later path. 4. Accelerated: a failing task gets its answer without waiting for a model. 5. Automated: nothing new.

- Return the Stage A verdict, with `stageBSource: 'none'`, before the judgment and before the spawner, when the overall Stage A verdict is `needs-clarification`.
- A Stage A finding that does not make the overall verdict `needs-clarification` keeps today's behavior.
- Update the note in RFC-0011 question 10 that says Stage B also runs after a Stage A failure. Change no other resolution text.

## Acceptance Criteria

- [ ] #1 A test shows that a task whose overall Stage A verdict is `needs-clarification` calls neither the judgment nor the spawner.
- [ ] #2 A test shows that the verdict of such a task equals the Stage A verdict and reports `stageBSource: 'none'`.
- [ ] #3 A test shows that a task which passes Stage A still runs the judgment and the spawner as before.
- [ ] #4 No task that is refused today is admitted after the change; a test covers each Stage A confidence level.
- [ ] #5 RFC-0011 question 10 no longer says that Stage B runs after a Stage A failure.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Found by the evidence check of DEC-0718 on 2026-12-28.
- **Authority.** Class (a) fix that brings the code to the signed-off design. The operator approved the filing in chat on 2026-12-28.
- **Known cost.** The author of a failing task sees only the Stage A findings in the first round, as section 4.4 intends. Shadow data for `dor.stage-b` no longer includes tasks that failed Stage A.
- **Knowledge store.** `cli-context query` was run on 2026-12-28 and returned no entry.
- **Control.** No gate is loosened: a Stage A failure is still refused.
