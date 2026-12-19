---
id: AISDLC-1664
title: 'feat(decisions): store the rubric draft with the evidence ledger and show the rubric sections (requirement, problem, cost, options with reject-all, counter-argument) on the Decisions screen'
status: In Progress
assignee: []
created_date: '2026-12-19'
labels:
  - desktop-app
  - decisions
  - rfc-0066
priority: high
dependencies: []
references:
  - ai-sdlc-plugin/skills/decision-rubric/SKILL.md
  - pipeline-cli/src/decisions/evidence-ledger.ts
  - pipeline-cli/src/cli/decisions.ts
  - control-contract/src/calls.ts
  - control-service/src/handlers.ts
  - desktop-app/src/views/DecisionsView.tsx
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the decision rubric ("How it is shown to the operator", `ai-sdlc-plugin/skills/decision-rubric/SKILL.md`) requires every researched decision to show the pick and why, what it costs, the one thing to check, and the six steps (requirement, problem, evidence, options with "what would reject all of these", recommendation with counter-argument and trace, domain review). The research agent writes all of it in its draft, but only the draft's hash (`draftSha256`) is kept with the ledger, so the Decisions screen shows a one-line body and the research findings only. On 2026-12-19 the operator opened DEC-0447 and could not tell what the decision was about (screenshot: title, the one-line liveness body, Recommendation, Why, Weakest assumption). The requirement stands. 2. Deleted: nothing; the draft already exists and is thrown away. 3. Simplified: keep the draft next to the ledger it is hashed against; no new authoring step. 4. Accelerated: the operator reads the question in the app instead of asking the planner. 5. Automated: `evidence attach` stores the draft; the screen renders it.

**Change.**

1. `cli-decisions evidence attach <id> <ledger> --draft <draft.md>` (and `add --evidence` / `answer --evidence` where a draft is given) stores the draft text beside the ledger (for example `.ai-sdlc/decisions/evidence/<DEC>.draft.md`), in the same filing commit. The draft hash must still equal `draftSha256`; a draft that does not match is refused as today.
2. A control call (extend `decisions.evidence` or add one) returns the stored draft text, or null when none is stored.
3. The Decisions screen shows the draft as a "What this is about" section above Research, rendered as Markdown, in the rubric order. Where the draft has the rubric's numbered steps (Requirement, Problem, Options, Counter-argument, Trace, Domain review) they render as labelled rows; a draft without them renders as plain text. The existing Recommendation / Why / Weakest assumption rows stay.
4. A decision with no stored draft shows its body as today, plus "No research question stored; request research to get one." No CLI command text appears in the app (operator ruling 2026-12-15).
5. Backfill: store the drafts that exist for the open decisions researched on 2026-12-19 (DEC-0447, 0448, 0449, 0450, 0451, 0453, 0454, 0525, 0520) from the planner's research folder if still present; otherwise they get one on the next research run.
6. The `decision-rubric` skill's research step says the draft is now stored and shown, so the draft is written for the operator to read.
7. Out of scope: research starting automatically (the drafted "decisions arrive researched" RFC).

## Acceptance Criteria

- [ ] #1 CLI test: `evidence attach --draft` stores the draft beside the ledger; a draft whose hash does not match is refused and nothing is stored.
- [ ] #2 Service test: the draft text is returned for a decision with one and null for a decision without.
- [ ] #3 View test: a stored draft renders as the "What this is about" section with the rubric steps as labelled rows; a missing draft shows the body and the request-research line.
- [ ] #4 Screenshot of DEC-0447 with its draft in the PR body.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "decision rubric research ledger draft decisions screen"` checked on 2026-12-19; no entries.
- **Records.** DEC-0442 (research step and ledger), AISDLC-1661 (attach command), AISDLC-1662 (research states on the screen), RFC-0066 (desktop app), the drafted "decisions arrive researched" RFC (not yet filed).
- **Operator, 2026-12-19:** "The decisions are not listing the details of the question it just gives a title ... I don't even know what it's about"; then "doesn't the decision rubric have a format for decisions"; approved this title and asked to land it asap.
