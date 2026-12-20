---
id: AISDLC-1663
title: 'feat(desktop-app): match the Decisions answer form to the mockup (per-option Choose and Accept, "something else" card, From line, shortcuts)'
status: Done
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

- [x] #1 View tests: per-card Accept and Choose buttons; a non-recommended pick needs the one-line reason; ⌘↵ submits.
- [x] #2 View tests: the something-else flow covers propose, answer, add-and-answer and reject.
- [x] #3 View tests: the From line, the disabled hint and aria-disabled, and the closed wording.
- [x] #4 Screenshots next to `choice-1.png`, `free-1.png` and `free-2.png` in the PR body.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "desktop decisions screen research"` checked on 2026-12-17; no entries cited.
- **Records.** RFC-0066 (desktop app), the 2026-12-14 mockup, AISDLC-1662 (same screen, so this task depends on it).
- **Operator, 2026-12-17:** "the design of the decisions isn't the same as the mock up"; asked for this task.

## Final Summary

## Summary

The Decisions answer form now matches the mockup: per-card Accept and Choose, Cmd+Enter, the From line, the disabled and closed wording, and the "something else" card. That card records the operator's text for the planner, and the operator confirms or rejects the reply (four new contract calls, contract 1.10.0).

## Changes

- desktop-app/src/views/AnswerForm.tsx
- desktop-app/src/views/AnswerForm.module.css
- desktop-app/src/views/SomethingElse.tsx
- desktop-app/src/views/DecisionsView.tsx
- desktop-app/src/views/planner-notice.ts
- desktop-app/src/views/submit-keys.ts
- desktop-app/src/views/answer-mockup.test.tsx
- desktop-app/src/views/write-views.test.tsx
- desktop-app/src/keys/bindings.ts
- desktop-app/src/design/components/Field.tsx
- desktop-app/docs/screenshots/decisions-answer/
- control-contract/src/calls.ts
- control-contract/src/version.ts
- control-service/src/writes.ts
- control-service/src/handlers.ts
- control-service/src/research-notify.ts
- control-service/src/view-files.ts
- control-service/src/proposals.test.ts
- pipeline-cli/src/decisions/proposal-request.ts
- pipeline-cli/src/decisions/proposal-request.test.ts
- pipeline-cli/src/decisions/decision-record.ts
- pipeline-cli/src/decisions/projection.ts
- pipeline-cli/src/cli/decisions.ts
- pipeline-cli/src/cli/decisions-answer.ts
- pipeline-cli/src/hierarchy/orient.ts
- docs/operations/decision-authority.md
- docs/operations/cli-hierarchy.md

## Design decisions

Draft PR. The last source edit after the full run was one CSS line (textarea font); format:check and the desktop-app tests were re-run after it and passed.

Not exercised: the something-else flow was not run live with a running app and planner; it is covered by view, service and pipeline-cli tests.

For reviewers:
- "Add the option and answer" adds an optional `addedOption` field to the `operator-answered` event.
- The disabled hint keeps the mockup's per-state wording for a failed research run or failed ledger.
- Cards are full pane width, not the mockup's narrower measure, to keep the AISDLC-1632 full-width reason field.
- The app screenshots render the Decisions view alone, without the rail or menu.

Hook blocks: the decision-mutation hook refused two of my Bash commands because heredoc text (docs, then a test comment) named the new `cli-decisions proposal` subcommand. Nothing ran either time. I wrote those files with the Edit and Write tools instead; no real decision catalog was touched.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
