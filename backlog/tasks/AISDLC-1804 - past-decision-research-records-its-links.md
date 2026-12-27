---
id: AISDLC-1804
title: 'feat(decisions): past decision research records its links for the decision map'
status: In Progress
assignee: []
created_date: '2026-12-26'
labels:
  - pipeline-cli
  - decisions
  - decision-map
priority: high
dependencies: []
references:
  - spec/schemas/decision-evidence-ledger.v1.schema.json
  - pipeline-cli/src/decisions/evidence-ledger.ts
  - pipeline-cli/attestation-core/evidence-ledger-core.mjs
  - .ai-sdlc/decisions/evidence/DEC-0615.json
  - docs/operations/decision-authority.md
---

## Description

**Problem.** The decision map draws links from the `structure` block of a decision's evidence ledger. On 2026-12-26 only 1 of the 185 ledgers in `.ai-sdlc/decisions/evidence/` had one, because AISDLC-1744 left older ledgers out. The links of the approved mockup were written by hand and never stored.

**Why the blocks cannot just be copied.** `evidence check` wants a `builds` and an `undo` entry with a quote for every option. AISDLC-1744 found no undo cost in the drafts for 38 of 56 options. Some quotes of the mockup also come from the draft of another decision, and the check looks only in the ledger's own draft.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the operator wants the map to show how past decisions connect; that needs links, and not the undo cost of options nobody will choose any more. 2. Deleted: option entries for settled decisions. 3. Simplified: links only, in the field that exists. 4. Accelerated: the mockup's data gives the first set. 5. Automated: nothing; new research already writes the block.

1. **Check.** For a settled decision a `structure` block may hold `links` and no `options`. An open decision still needs every option entry. Every other rule stays: each quote is in the ledger's own draft word for word, and each target exists.
2. **First set.** The decisions of the mockup that have a ledger with a stored draft: DEC-0581, DEC-0615 to DEC-0618, and DEC-0623 to DEC-0631. Source: `/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.ai-sdlc/artifacts/_drafts/decision-map/graph.json` (git-ignored, readable by absolute path). A link whose quote is in the draft of the other decision is recorded in that decision's ledger, when the direction can be stated there. A link that no draft supports is left out.
3. **Second set.** The other settled decisions whose ledger has a stored draft: record a link where the draft names another decision id. Its type follows what the sentence says; when the sentence does not say, the type is `relates`.
4. **Not changed.** No draft, draft hash, entry, answer or decision record changes. A ledger with no stored draft gets no block.
5. **Report.** The PR body lists the links added for each decision, and each mockup link that was left out with its reason.

This task names the files it may change under `.ai-sdlc/`: the `structure` field of the ledgers in `.ai-sdlc/decisions/evidence/`, and nothing else there.

## Acceptance Criteria

- [ ] #1 A settled decision's ledger with `links` and no `options` passes the check; the same block on an open decision fails and names the missing options (tests).
- [ ] #2 A quote that is not in the ledger's own draft still fails, and so does an unknown target (tests).
- [ ] #3 Every changed ledger passes `cli-decisions evidence check`, and its diff touches only `structure`.
- [ ] #4 Each of the mockup's 34 links is either recorded or listed in the PR body with the reason.
- [ ] #5 No ledger without a stored draft is changed.
- [ ] #6 `docs/operations/decision-authority.md` describes the rule for settled decisions.
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Operator, 2026-12-26:** approved in the planner session ("yes include them and file it").
- **Related.** AISDLC-1744 (the field and the check), AISDLC-1803 (draws settled decisions). Either can land first.
- **Control.** The check for open decisions, which guards what the operator is asked, is unchanged.
- **Not in this task.** DEC-0665 and DEC-0681 are open; the planner adds their blocks with new research.
- **Knowledge store.** `cli-context query "decision map links settled decisions"` returned no entries on 2026-12-26.
