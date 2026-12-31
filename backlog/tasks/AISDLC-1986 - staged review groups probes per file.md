---
id: AISDLC-1986
title: 'fix(pipeline-cli): the staged review groups hunk probes so large changes keep their evidence'
status: To Do
assignee: []
created_date: '2026-12-31'
labels:
  - pipeline-cli
  - review
  - rfc-0052
priority: high
dependencies: []
references:
  - pipeline-cli/src/review-plan/baseline.ts
  - pipeline-cli/src/review-plan/fallback.ts
  - pipeline-cli/src/review-plan/validate.ts
  - pipeline-cli/src/review-plan/executor.ts
  - pipeline-cli/src/review-synth/ground.ts
  - pipeline-cli/src/review-staged/verdict.ts
assumes:
  - RFC-0052
dispatchable: true
---

## Description

**Problem.** The staged shadow review blocks large changes for missing coverage that it paid to collect. Since the restart on 2026-12-31T00:26:24Z, `cli-reviews compare --bar` shows 10 cases, 0 finding blocks and 6 coverage blocks.

The plan holds one read probe for each hunk and mostly one trace probe too. The executor runs all of them, then hands out the 200,000-byte evidence budget in plan order (`executor.ts`, step 4), so the last probes keep nothing. Saved runs, read on 2026-12-31:

| Task | Hunks | Probes | Probes with no evidence left | Result |
|---|---|---|---|---|
| AISDLC-1943 | 118 | 236 | 177 | incomplete-coverage |
| AISDLC-1940 | 113 | 224 | 166 | incomplete-coverage |
| AISDLC-1936 | 24 | 84 | 18 | approved |
| AISDLC-1937 | 15 | 48 | 0 | approved |

A few of these entries are empty because the probe was refused or failed, not because of the budget. In all seven runs read, every hunk has `judged: false`, so every hunk counts as high risk and any uncovered one blocks.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a high-risk hunk without evidence must still block (DEC-0040); what is wrong is a probe for each hunk. 2. Deleted: the separate probes for hunks of the same file. 3. Simplified: one probe names several line ranges, which the probe target already supports. 4. Accelerated: fewer model calls in each run. 5. Automated last: no new automation.

- Group the read probes, and separately the trace probes, by file. Split a group only when its ranges would not fit the per-probe limits. Coverage still counts each hunk by its own range.
- Hand out the total budget so that no probe is starved by its place in the plan: small entries are kept whole and the rest share what is left.
- An entry cut so far that it holds no usable evidence for a hunk does not cover that hunk. A small remainder must never turn a block into an approval.
- Do not raise the default budget, and do not change which hunks count as high risk.
- Bump `BASELINE_CHECKLIST_VERSION`.

## Acceptance Criteria

- [ ] #1 A plan for a change with at least 100 hunks in about 20 files, like AISDLC-1943, has less than half the probes it has today, and every high-risk hunk still has a probe (test).
- [ ] #2 With evidence larger than the budget, the last probe in the plan keeps a share, and reversing the plan order does not change which probes keep evidence (test).
- [ ] #3 A high-risk hunk whose evidence is empty or only the truncation marker still gives `incomplete-coverage` (test).
- [ ] #4 A grouped probe that failed or was refused leaves all its hunks uncovered (test).
- [ ] #5 The PR body compares probe count, evidence bytes and uncovered hunks before and after for the saved risk maps of AISDLC-1943 and AISDLC-1940, or says which part could not be replayed without a model.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Report of the dispatch session on 2026-12-31, checked by the planner in the code and in seven saved runs. DEC-0692: a class (a) fix is filed at once after a duplicate check.
- **Decisions.** DEC-0040 (fail closed on coverage), DEC-0149 (staged leaves never gate).
- **Related.** AISDLC-679 (comparison window and switch decision, operator), AISDLC-1939 (sampling, does not fix this), AISDLC-1972 and AISDLC-1973 (earlier fixes of the same review).
- **Not covered.** Why no hunk carries a risk score; the planner follows that up separately.
