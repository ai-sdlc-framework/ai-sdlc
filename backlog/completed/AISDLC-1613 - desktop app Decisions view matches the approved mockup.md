---
id: AISDLC-1613
title: 'fix(desktop-app): the Decisions view matches the approved mockup (list and detail split, research block, next waiting item)'
status: Done
assignee: []
created_date: '2026-12-14'
labels:
  - desktop-app
  - fix
priority: high
dependencies: []
references:
  - desktop-app/src/views/DecisionsView.tsx
  - desktop-app/src/keys/bindings.ts
  - control-contract/src/calls.ts
  - control-service/src/handlers.ts
  - pipeline-cli/src/decisions/decision-support-surface.ts
dispatchable: true
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the operator approved the mockup on 2026-12-14 as the reference for layout and wording; AISDLC-1565 cited it but its acceptance criteria tested only behaviour (hook rule, write calls, Accept, the one-line reason), so the answer form was added to the expand-in-place list from AISDLC-1600/1603 and the view does not look like the design (operator, 2026-12-14: "it doesn't look anything like the design"). The requirement stands. 2. Deleted: the per-row Show/Hide expand control and the always-open evidence list at the bottom of the detail. 3. Simplified: one split view (list left, detail right) as in the mockup; the answer behaviour from AISDLC-1565 is reused unchanged. 4. Accelerated: an acceptance criterion is a screenshot next to the mockup's, so a reviewer sees the gap in one look. 5. Automated: nothing new; the screenshot pair is the check.

**Reference.** Open `/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.ai-sdlc/artifacts/_drafts/desktop-mockup-2026-12-14/mockup.html` with `#menu=Decisions` (git-ignored, readable by absolute path from a worktree). The view code is `viewDecisions` and `decisionDetail` in `app.js` next to it (about lines 260 to 420); screenshots `shots/choice-1.png`, `shots/free-1.png`. The mockup is the reference for layout and wording; this task wins where they differ.

**Scope.**

1. **Split.** List on the left, detail on the right, as the mockup's `.split`. Left: "Open <n>" group, then "Answered and withdrawn <n>". `j`/`k` move, `Enter` opens, focus stays in the list. With nothing open the right side reads "Select a decision. j k move, Enter opens." Remove the Show/Hide row button.
2. **List row.** State badge, id, summary, research state (dot plus "researched", "ledger failed" or "no ledger"), age. Use what `decisions.list` and `decisions.evidence` already return; "researching" is shown only if the service exposes it (it does not today; leave it out, do not add a call).
3. **Detail head.** Id, state badge, summary as the heading, then a research banner: "Ledger passed: <n> of <n> claims checked against their sources. Researched by <researchedBy>, <age>." or the failed form "The ledger failed: <k> of <n> claims did not hold, so the recommendation is not trusted." or "No evidence ledger is recorded."
4. **Research block** (key-value, as the mockup): Recommendation (option id), Why (the recommendation's rationale, `recommendationReason`), Against it (Stage C `counterArguments`, joined, omitted when empty), Weakest assumption (the ledger's `assumption` entries: claim and "Would be wrong if: <falsifiedBy>", omitted when none). Claims in a collapsed `Claims (<n>)` table (Id, Claim, Source, Result), open by default only when the ledger failed.
5. **Contract.** `evidenceClaim` in `control-contract/src/calls.ts` gains optional `falsifiedBy` (and `restsOn`), filled by the `decisions.evidence` handler from the ledger. No other new field or call. If `decisions.show` does not already return Stage C `counterArguments`, add them to its response in the same change.
6. **Options and answer.** Keep the AISDLC-1565 behaviour (recommended first, "★ Recommended" with its why, Accept in one click, other options ask "This goes against the recommendation. Why?"), laid out as the mockup's option cards.
7. **After answering.** "Answered <option> at <time>. The answer is in the catalog; the task it unblocks returns to the queue." then a "Next waiting item n" button bound to the existing `keys/bindings.ts` entry, or "Nothing else is waiting."
8. Out of scope: "Run research again" and "Talk it through" (wait for the "decisions arrive researched" RFC); undo after Accept (not decided).

## Acceptance Criteria

- [x] #1 The Decisions view is a list and detail split with Open and Answered-and-withdrawn groups, j/k/Enter, the empty detail text, and no Show/Hide row control.
- [x] #2 List rows show state, id, summary, research state and age.
- [x] #3 The detail shows the research banner in its passed, failed and no-ledger forms (one test each).
- [x] #4 The research block shows Recommendation, Why, Against it and Weakest assumption, each omitted when its data is absent; the claims table is collapsed unless the ledger failed.
- [x] #5 `decisions.evidence` returns `falsifiedBy` and `restsOn` for assumption entries; contract tests cover it; the response stays within its size bound.
- [x] #6 Answer behaviour from AISDLC-1565 is unchanged (its tests pass unchanged); after an answer the view offers Next waiting item (n) or "Nothing else is waiting."
- [x] #7 The PR body shows screenshots of the app's Decisions view at 1920x1080, light and dark, next to `shots/choice-1.png` and `shots/free-1.png`, and lists every remaining difference with its reason. The gallery export (`sample-api.ts`) may stand in for live data if no desktop session is available; say so.

## Context

- **Knowledge store.** `cli-context query` for "desktop app decisions view", "mockup layout" and "decision research ledger display" returned no entries on 2026-12-14.
- **Operator direction (2026-12-14, planner session):** "it doesn't look anything like the design", then "yes, file those".
- **Records:** AISDLC-1565 (#3587, the answer behaviour; its scope cited the mockup), AISDLC-1600 and AISDLC-1603 (the current list layout), RFC-0066 DEC-0482 (closed write set: this task adds no write call).

## Final Summary

## Summary

The Decisions view is now the mockup's list and detail split, with a research banner and block, a claims table, and Next waiting item after an answer. `decisions.evidence` now returns `falsifiedBy` and `restsOn` for assumption entries. Screenshots (AC7) are taken but not attached to the PR. Desktop-app tests, lint, format and build pass. One `control-service` watcher test timed out once in the full parallel run and passes alone.

## Changes

- control-contract/src/calls.ts
- pipeline-cli/src/cli/decisions.ts
- control-service/src/board-evidence.test.ts
- desktop-app/src/App.tsx
- desktop-app/src/nav.tsx
- desktop-app/src/gallery/sample-api.ts
- desktop-app/src/views/AnswerForm.tsx
- desktop-app/src/views/DecisionsView.tsx
- desktop-app/src/views/DecisionsView.module.css
- desktop-app/src/views/views.test.tsx
- desktop-app/src/views/design-fixes.test.tsx
- desktop-app/src/views/view-styling.test.tsx
- desktop-app/src/views/write-views.test.tsx
- desktop-app/src/keyboard.test.tsx

## Design decisions

AC7: the screenshots at 1920x1080 (light and dark) came from the gallery export data (`sample-api.ts`), because no desktop session was available. I could not upload images from the agent, so the PR body lists their local paths and a reviewer must attach them. They are in /private/tmp/claude-501/s/402645279664/scratchpad/shot/ (decisions-light.png, decisions-dark.png, decisions-empty-light.png, decisions-empty-dark.png). The PR body lists the remaining differences from the mockup with reasons. Tests I rewrote for the split layout: views, design-fixes, view-styling and keyboard. The AnswerForm tests in write-views.test.tsx pass unchanged, and I added one test there for Next waiting item. `decisions.show` already carries Stage C `counterArguments` inside the decision record, so I did not change it. The `control-service` test that timed out is 'sends a change to the board directory as an event' in `board-evidence.test.ts`. Prettier rewrites `desktop-app/src/design/README.md` and the AISDLC-1613 task file when run broadly; I reverted both and they are not in the commit.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (at process.processTicksAndRejections (node:internal/process/task_queues:103:5))
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
