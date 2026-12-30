---
id: AISDLC-1972
title: 'fix(pipeline-cli): the staged review verdict sees the evidence its probes gathered'
status: To Do
assignee: []
created_date: '2026-12-30'
labels:
  - pipeline-cli
  - review
  - rfc-0052
priority: high
dependencies: []
assumes: [RFC-0052]
references:
  - pipeline-cli/src/review-synth/prompts.ts
  - pipeline-cli/src/review-synth/budget.ts
  - pipeline-cli/src/review-synth/ground.ts
  - pipeline-cli/src/review-synth/review-synth.test.ts
  - pipeline-cli/src/review-staged/pipeline.ts
  - pipeline-cli/src/review-staged/verdict.ts
  - pipeline-cli/src/attestation/reviews-compare.ts
  - docs/operations/staged-review.md
dispatchable: true
---

## Description

**Problem.** The staged review blocks changes it found nothing serious in. In 45 rounds only it blocked; none of the 45 had a staged-only major or critical finding. The saved verdicts say "not approved because of missing evidence, not because of a blocking defect".

**Cause, measured on the 121 saved runs without a major or critical finding (`_staged-review/*`, 2026-12-30).** The probes read the code, then the synthesizer prompt drops their evidence: `DEFAULT_SYNTH_EVIDENCE_BUDGET_TOKENS` is 20,000, while the executor may return 200,000 bytes (about 50,000 tokens).

| Runs | Usable evidence cut (median) | Uncovered hunks before the cut | After the cut |
|---|---|---|---|
| 68 approved | 17% | 0 | 0 |
| 37 blocked by the synthesizer | 56% | 0 | 7 |
| 16 blocked by the coverage gate | 35% | 1 | 8 |

Three faults add up:

1. The synthesizer budget is far below the executor budget, so evidence is paid for and then dropped.
2. `budgetByRank` stops at the first item that does not fit and takes several probes of one top-ranked hunk before the first probe of the next hunk.
3. `finalizeStagedReview` computes uncovered hunks from all evidence, before the cut. The synthesizer judges what is left after it. The verdict is then `approved: false` with no `reason`, and the comparison counts it as a false alarm about the code.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: failing closed on an unseen high-risk hunk (DEC-0040) stands; dropping gathered evidence is not required by anything. 2. Deleted: the separate, smaller synthesizer evidence budget. 3. Simplified: one budget, one count of uncovered hunks. 4. Accelerated: nothing. 5. Automated last: nothing.

- Derive the synthesizer evidence budget from `evidenceBudgetBytes` (four bytes per token), so evidence the executor was allowed to return fits.
- When a cut is still needed, keep one probe with evidence per hunk first, in rank order, then the rest in rank order. An item that does not fit is skipped, not a stop for all that follow.
- Compute the uncovered hunks once, from the evidence the synthesizer was given. The prompt and the coverage gate use that one list.
- The coverage gate alone decides on coverage: the synthesizer names uncovered hunks in its summary and does not withhold approval for them. An uncovered high-risk hunk still gives `approved: false` with `incomplete-coverage`. Medium and low risk hunks are listed and do not block, as `verdict.ts` already documents.
- Write the block reason to the staged row of the reviews ledger. `cli-reviews compare` reports coverage blocks as their own count beside finding blocks. `--bar` keeps counting both; the bar is not loosened.

## Acceptance Criteria

- [ ] #1 A test shows that evidence of the full executor budget reaches the synthesizer prompt uncut.
- [ ] #2 A test with a budget too small for all evidence shows that every hunk with evidence keeps at least one probe before any hunk gets a second one, and that one oversized item does not drop the items after it.
- [ ] #3 A test shows that the prompt and the coverage gate name the same uncovered hunks when evidence was cut.
- [ ] #4 Tests show that an uncovered high-risk hunk gives `incomplete-coverage`, and that an uncovered medium or low risk hunk alone does not block.
- [ ] #5 A test shows that the ledger row carries the reason, and that `compare` counts coverage blocks and finding blocks apart while the `--bar` result is unchanged.
- [ ] #6 The PR body lists, for the saved runs of AISDLC-1774, 1798, 1799, 1800 and 1804, the uncovered hunks after the cut before and after this change, computed without a model call.
- [ ] #7 `docs/operations/staged-review.md` describes the one budget and the two kinds of block.
- [ ] #8 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- DEC-0040 (an uncovered high-risk hunk fails closed) is kept. AISDLC-1928 gave the review its stage 1 facts and did not touch this budget; after it 2 of 12 blocks were confirmed.
- AISDLC-1973 connects the dependency lookup; AISDLC-1974 replays and turns the run on again.
