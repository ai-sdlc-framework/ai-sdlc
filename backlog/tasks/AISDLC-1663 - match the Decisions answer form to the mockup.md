---
id: AISDLC-1663
title: 'feat(desktop-app): match the Decisions answer form to the mockup (per-option Choose and Accept, "something else" card, From line, shortcuts)'
status: In Progress
assignee: []
created_date: '2026-12-17'
labels:
  - desktop-app
  - rfc-0066
priority: medium
dependencies:
  - AISDLC-1662
references:
  - desktop-app/src/views/AnswerForm.tsx
  - desktop-app/src/views/DecisionsView.tsx
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the answer area differs from the approved mockup (`.ai-sdlc/artifacts/_drafts/desktop-mockup-2026-12-14/app.js`, lines about 353-403; shots `choice-1.png`, `free-1.png`, `free-2.png`). The operator noticed the difference while testing on 2026-12-17. The requirement stands. 2. Deleted: the separate bottom "Send answer" button and the whole-card click. 3. Simplified: one button per option card. 4. Accelerated: the ⌘↵ shortcut. 5. Automated: nothing new.

**Change.** The answer form follows the mockup:

1. Each option card has its own button: "Accept" on the recommended card, "Choose" on the others. A non-recommended pick still asks for one line first, with the hint text "One line. Recorded with your answer.". The submit button reads "Answer <option> ⌘↵" and ⌘↵ submits.
2. Add the "something else / Talk it through" card. The operator types a free-text answer, the planner proposes an existing option or a new one, and the operator confirms with "Answer X" or "Add the option and answer", or rejects with "That's not what I meant". If the planner call this needs does not exist in the control contract, add it as a request the planner answers, the same way as AISDLC-1662's research request; the app never starts an agent itself.
3. The detail sub-header shows "From <source>" (for example "From escalation from ai-sdlc-executor-aisdlc-1577") when the decision records a source.
4. The disabled-answer hint reads "You can answer once the research ledger passes." and the choices block is `aria-disabled`.
5. Closed decisions show "Closed <age> ago. The record and its reason stay in the catalog."
6. Keep what the app has beyond the mockup (the malformed-ledger and read-error states, the splitter, assumption claims).

## Acceptance Criteria

- [ ] #1 View tests: per-card Accept and Choose buttons; a non-recommended pick needs the one-line reason; ⌘↵ submits.
- [ ] #2 View tests: the something-else flow covers propose, answer, add-and-answer and reject.
- [ ] #3 View tests: the From line, the disabled hint and aria-disabled, and the closed wording.
- [ ] #4 Screenshots next to `choice-1.png`, `free-1.png` and `free-2.png` in the PR body.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "desktop decisions screen research"` checked on 2026-12-17; no entries cited.
- **Records.** RFC-0066 (desktop app), the 2026-12-14 mockup, AISDLC-1662 (same screen, so this task depends on it).
- **Operator, 2026-12-17:** "the design of the decisions isn't the same as the mock up"; asked for this task.
