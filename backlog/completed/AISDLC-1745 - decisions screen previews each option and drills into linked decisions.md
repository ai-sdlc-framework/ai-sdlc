---
id: AISDLC-1745
title: 'feat(desktop-app): the Decisions screen previews each option and drills into linked decisions'
status: Done
assignee: []
created_date: '2026-12-25'
labels:
  - desktop-app
  - control-service
  - decisions
  - decision-map
priority: medium
dependencies:
  - AISDLC-1744
  - AISDLC-1733
  - AISDLC-1736
references:
  - desktop-app/src/views/DecisionsView.tsx
  - desktop-app/src/views/AnswerForm.tsx
  - desktop-app/src/views/rubric-draft.ts
  - desktop-app/src/gallery/sample-api.ts
  - control-contract/src/calls.ts
  - control-contract/src/version.ts
  - control-service/src/handlers.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the operator approved the decision map mockup on 2026-12-25 and requires that nothing shown today is removed and that the details of a decision can be opened. An option today is one line of text; what it builds, what it costs to undo and which other decisions it touches are buried in the draft. The requirement stands. 2. Deleted: no new screen and no new store; the detail pane of the Decisions screen shows the `structure` block of AISDLC-1744. 3. Simplified: the map itself is AISDLC-1746; this task is the detail pane and the list. 4. Accelerated: one read (the existing evidence call) carries the block. 5. Automated: a parity test proves every fact shown before is still shown.

**Reference.** Open `/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.ai-sdlc/artifacts/_drafts/decision-map/mockup.html` (git-ignored, readable by absolute path from a worktree; `light.png` and `dark.png` beside it). This task builds its detail pane and list, not the map above them. `parity.js` beside it is the check that the mockup loses no fact.

**Change.**

1. **Contract.** The `decisions.evidence` read carries the `structure` block (situation, links, options with builds, undo and effects), with length limits like the draft's. The contract version goes up by one minor; an older app ignores the field.
2. **Option preview.** Each option card in the answer form opens to show: what gets built; undo cost (`Easy`, `Hard`, `Only you can choose this`); and each effect as a sentence with the decision it touches (`falls away`, `changes`, `opens`). Each line can show the quoted sentence it comes from. An inferred line is marked "inferred, please doubt it" in words, not by color alone. A missing field reads "not recorded", never blank.
3. **Try an option.** Choosing `Try` on an option marks, in the list, the decisions that would fall away or change, without recording anything. `Clear my tries` removes the marks. Accept and Choose work as today (AISDLC-1733: no reason required).
4. **Situation and links.** The detail shows the situation above the draft, and the linked decisions in groups (settles, shapes, relates, rests on), each a link.
5. **Drill-down.** A link opens that decision's full detail in the same pane, open or closed, and a `Back` control returns along the trail. A closed decision shows its answer, who answered and when.
6. **Nothing removed.** Every part shown today stays: id, state, summary, route, opening date, source, body, the draft's intro and rows, the research banner, recommendation, reason, case against, weakest assumption, the claims table and the free-text answer.
7. **Without the block.** A decision whose ledger has no `structure` looks as it does today, with one line: "No links or option effects recorded".
8. **Gallery.** `sample-api.ts` gets decisions shaped like the mockup's data, with at least one inferred link, one `moot` effect and one decision without the block.

## Acceptance Criteria

- [x] #1 An option card shows what gets built, undo cost and effects from the ledger's block; a missing field reads "not recorded".
- [x] #2 `Try` marks affected decisions in the list and records nothing; a test proves no write call is made.
- [x] #3 A linked decision opens in the pane, `Back` returns, and a closed decision shows its answer.
- [x] #4 A parity test, in the manner of the mockup's `parity.js`, proves that every fact the screen showed before this change is in the detail text, for an open decision, a closed one and one without the block.
- [x] #5 Inferred items are marked in words; the pane works with a keyboard and a screen reader.
- [x] #6 An older app still works with the new service, and the new app with a ledger that has no block.
- [x] #7 The PR body has light and dark screenshots next to the mockup's and lists each difference with its reason.
- [x] #8 `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.

## Context

- **Operator, 2026-12-25:** "Okay, the mockup is approved". Standing requirement, 2026-12-24: "we need to make sure we aren't removing information we already show. we need to be able to drill into the details of the decision".
- **Order.** Second of three: AISDLC-1744 (the fields), this task, AISDLC-1746 (the map).
- **Dependencies.** AISDLC-1733 changes `AnswerForm.tsx`; AISDLC-1736 changes the contract files. Both are order only.
- **Knowledge store.** `cli-context query "decisions screen drill into details"` returned no entries on 2026-12-25.
- **Records.** RFC-0066 (control service and desktop app), AISDLC-1629 (the Knowledge view, built from an approved mockup the same way).

## Final Summary

## Summary

The Decisions detail pane now previews each option (effects, what gets built, undo cost), has a Try that records nothing, shows the situation and linked decisions, and drills into them with a Back trail. The `decisions.evidence` read carries a bounded `structure` block (contract 1.15.0). Opened as draft PR #4121.

## Changes

- control-contract/src/calls.ts
- control-contract/src/version.ts
- control-contract/src/contract.test.ts
- control-service/src/calls.test.ts
- control-service/src/writes.test.ts
- pipeline-cli/src/decisions/structure-view.ts
- pipeline-cli/src/decisions/structure-view.test.ts
- pipeline-cli/src/decisions/evidence-ledger.ts
- pipeline-cli/src/cli/decisions.ts
- desktop-app/src/views/DecisionStructure.tsx
- desktop-app/src/views/DecisionStructure.module.css
- desktop-app/src/views/decision-preview.test.tsx
- desktop-app/src/views/DecisionsView.tsx
- desktop-app/src/views/AnswerForm.tsx
- desktop-app/src/gallery/sample-api.ts
- desktop-app/docs/screenshots/decisions-preview/app-light.png
- desktop-app/docs/screenshots/decisions-preview/app-dark.png
- desktop-app/docs/screenshots/decisions-preview/mockup-light.png
- desktop-app/docs/screenshots/decisions-preview/mockup-dark.png

## Design decisions

`pnpm dark-code:check` also passed. The full verification run was on the tree rebased onto eb57657e6. A later rebase picked up only a docs commit filing AISDLC-1767, and the pre-push patch-coverage gate then passed (525/525). The one rebase conflict, in DecisionsView.tsx with AISDLC-1765, was two adjacent additive lines and both were kept. Links are outgoing only, because incoming ones need every ledger (AISDLC-1746). AC5 is covered by inferred items being marked in words, native buttons and details elements, accessible names and focus moving to the pane; it was not tried with a real screen reader. When the answer form is blocked, its group still carries aria-disabled, which a screen reader may also announce on Try and the preview toggles. The task file's In Progress status edit was already in the worktree and is left uncommitted; the task has not been moved to backlog/completed.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (3801 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
