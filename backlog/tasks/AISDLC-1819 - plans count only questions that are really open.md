---
id: AISDLC-1819
title: 'fix(pipeline-cli): plans count only questions that are really open'
status: In Progress
assignee: []
created_date: '2026-12-27'
labels:
  - pipeline-cli
priority: medium
dependencies: []
assumes:
  - RFC-0001
  - RFC-0012
  - RFC-0036
  - RFC-0038
  - RFC-0039
references:
  - pipeline-cli/src/dor/upstream-oq-gate.ts
  - pipeline-cli/src/dor/upstream-oq-gate.test.ts
  - pipeline-cli/src/read-seam/rfcs.ts
  - spec/rfcs/open-question-counts.json
  - spec/rfcs/open-question-record-baseline.json
---

## Description

**Problem.** The Plans screen of the desktop app shows 8 open questions for RFCs (10 with the template), and only 2 are real. The operator asked on 2026-12-27 why the Decisions screen shows fewer. Measured with `findUnresolvedOqEntries` on `main` that day:

| File | Counted | Real | Why |
| ---- | ------- | ---- | --- |
| RFC-0012 | 4 | 0 | lines 860 to 863 are answered: each starts with a check mark after the number and holds its answer |
| RFC-0036 | 2 | 0 | lines 302 and 303 are placeholders in a fenced `markdown` example |
| RFC-0001 template | 2 | 0 | placeholders of the template, listed as plan `RFC-NNNN` |
| RFC-0038 | 1 | 1 | DEC-0665 |
| RFC-0039 | 1 | 1 | DEC-0681 |

**Cause.** `findOqEntries` in `pipeline-cli/src/dor/upstream-oq-gate.ts` does not skip fenced code, so it takes the first `## Open Questions` heading even inside an example. `RESOLUTION_MARKERS` accepts a check mark only before the word RESOLVED. `listRfcs` in `pipeline-cli/src/read-seam/rfcs.ts` includes the template. The DoR gate uses the same finder, so it can refuse a task over questions that are already answered. It refused the first draft of this task for that reason.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the count tells a person what still needs an answer, so an answered question or an example must not count. 2. Deleted: the template from the plan list. 3. Simplified: one finder stays the only counter for the app, the DoR gate and the count check. 4. Accelerated: nothing. 5. Automated: nothing.

- Skip fenced code blocks when `findOqEntries` looks for the section and for questions. Keep the line numbers of the file.
- Treat a numbered question whose text starts with a check mark directly after the number as resolved. A check mark elsewhere in a question does not resolve it.
- Leave the template (`RFC-NNNN`) out of `listRfcs`.
- Update `open-question-counts.json` and shrink `open-question-record-baseline.json` to match.
- Do not edit the text of any RFC and add no resolution marker.

## Acceptance Criteria

- [ ] #1 An `Open Questions` heading or list inside a fenced block is not counted, and a real section after it is found with the right file lines (test).
- [ ] #2 `1. ` followed by a check mark and an answer counts as resolved; a question with a check mark later in its text stays open (test).
- [ ] #3 `listRfcs` does not return the template (test).
- [ ] #4 On the RFCs of this repository only RFC-0038 and RFC-0039 have open questions, one each, among the listed plans, and `pnpm rfc:check` passes.
- [ ] #5 The DoR gate still refuses a task that requires an RFC with a real open question (existing or new test).
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Operator question on 2026-12-27, measured by the planner.
- **Related.** AISDLC-1320 and AISDLC-1700 shaped the counting rule; AISDLC-1580 added the count check; AISDLC-1608 added the count to the app.
- **Not covered.** RFC-0012 also lists Q5 to Q8 as plain bullets that no counter sees. The planner settles those separately.
- **Knowledge store.** `cli-context query` returned no entries on 2026-12-27.
- **Control.** The gate keeps refusing real open questions. Only text that is answered or an example stops counting.
