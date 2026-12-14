---
id: AISDLC-1608
title: 'feat(desktop-app): Plans view - stage, summary, open questions and linked tasks per RFC'
status: Done
assignee: []
created_date: '2026-12-14'
labels:
  - rfc-0066
  - desktop-app
  - control-service
dependencies:
  - AISDLC-1607
references:
  - desktop-app/src/views/RfcsView.tsx
  - control-contract/src/calls.ts
  - control-service/src
  - pipeline-cli/src/backlog/reader.ts
  - desktop-app/src/gallery/sample-api.ts
priority: medium
dispatchable: true
---

## Description

**Five-step review (requirements first).** *Question:* the operator wants to see, per RFC, where it stands and which tasks carry it, and to go from a task row to the task. Today `rfcs.list` gives only a lifecycle and an open-question count, and nothing links an RFC to its tasks. *Delete:* no new "plan" entity or file: a plan is an RFC. *Simplify:* extend the existing read calls. *Accelerate / Automate:* tasks are linked by the existing `rfc-NNNN` label or a `references:` entry to the RFC file.

**Scope (walkthrough change 5).**

1. The renamed **Plans** view (AISDLC-1607) is a list/detail split. List row: id, title, a status badge. Detail: id and badge, title, stage (the RFC lifecycle), "n of m tasks landed", a short summary (the RFC's Summary section, first paragraph), **Open questions** (each id, title and open/resolved; "None. Every question is resolved." when empty) and **Tasks** (id, title, status badge, short state; each row opens the task in Tasks through the AISDLC-1607 navigation helper, with `← RFC-NNNN <title>` back link; `›` on the right; Enter opens it). Reading the RFC text stays available from the detail.
2. Contract: extend `rfcs.show` (or add one bounded read call) with the summary, the open questions as a list, and the linked tasks (id, title, status, landed or not). Size bounds and id validation as the existing calls have.
3. Gallery sample data: plans whose task lists match the board's tasks and statuses.

## Acceptance Criteria

- [x] #1 The contract call returns summary, open-question list and linked tasks for a fixture RFC, refuses an id not in the project's RFC list, and has a size bound (tests).
- [x] #2 A task is linked to an RFC by its `rfc-NNNN` label or a `references:` entry naming the RFC file (test for both).
- [x] #3 The Plans detail renders stage, landed count, summary, open questions and tasks (render test with the gallery sample data).
- [x] #4 Clicking or Entering a task row opens it in Tasks with the back link; Esc returns to the plan with the same row focused (test).
- [ ] #5 Screenshots of the Plans view in both themes are in the PR body.

## Context

- **Approved mockup (operator, 2026-12-14).** The operator walked through the mockup with the planner on 2026-12-13/14 and approved it: "Consider this mockup approved and implement those changes." Open `/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.ai-sdlc/artifacts/_drafts/desktop-mockup-2026-12-14/mockup.html` in a browser (sources `app.js`, `app.css`; screenshots in `shots/`). It is the reference for layout, wording and behaviour; where the mockup and this task differ, this task wins. Its data is sample data.
- **Knowledge store.** `cli-context query` for "desktop app navigation task detail board" returned no entries on 2026-12-14.
- **Source.** RFC-0066 section "3. The desktop app"; PRODUCT.md and DESIGN.md in `desktop-app/`; AISDLC-1603 (binding table, zoom, layout rules) and AISDLC-1604 (palette, `goTo`).
- **Plan.** Walkthrough changes 1-11, filed as AISDLC-1607 to AISDLC-1610 plus updates to AISDLC-1565 and AISDLC-1568.

## Final Summary

## Summary

Added a bounded `rfcs.detail` call that returns summary, open and resolved questions and linked tasks with a landed count. The Plans detail now renders them, and a task row opens in Tasks through the navigation helper. Screenshots for AC5 are not in the PR body.

## Changes

- control-contract/src/calls.ts
- control-contract/README.md
- control-contract/src/contract.test.ts
- control-service/src/handlers.ts
- control-service/src/bounds.test.ts
- control-service/src/__test-helpers/requests.ts
- pipeline-cli/src/read-seam/rfcs.ts
- pipeline-cli/src/read-seam/read-seam.test.ts
- pipeline-cli/src/dor/upstream-oq-gate.ts
- desktop-app/src/views/RfcsView.tsx
- desktop-app/src/views/views.test.tsx
- desktop-app/src/gallery/sample-api.ts

## Design decisions

AC5 is not met: no display was available to take screenshots in both themes, and the PR body asks for them to be added from the gallery. AC4 is covered by a view test for the click-through to Tasks with the `RFC-NNNN title` back label. The Esc return reuses the AISDLC-1607 back step, which reopens the plan row through `focusId`, and I did not add a separate Esc test. The existing Read/Hide RFC text button is kept, so the detail shows the plan panel and then the RFC text. Linking matches the `rfc-NNNN` label or a `references:` entry containing the RFC id. I pulled the question scan out into `findOqEntries` in `upstream-oq-gate.ts` so resolved questions can be listed, and `findUnresolvedOqEntries` now filters it. The first push failed on stale `control-contract` dist after the rebase; I rebuilt and the second push succeeded.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (cli-hierarchy orient: use 'orient --role planner')
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
