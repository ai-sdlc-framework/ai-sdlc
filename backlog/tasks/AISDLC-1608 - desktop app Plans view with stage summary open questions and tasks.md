---
id: AISDLC-1608
title: 'feat(desktop-app): Plans view - stage, summary, open questions and linked tasks per RFC'
status: In Progress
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

- [ ] #1 The contract call returns summary, open-question list and linked tasks for a fixture RFC, refuses an id not in the project's RFC list, and has a size bound (tests).
- [ ] #2 A task is linked to an RFC by its `rfc-NNNN` label or a `references:` entry naming the RFC file (test for both).
- [ ] #3 The Plans detail renders stage, landed count, summary, open questions and tasks (render test with the gallery sample data).
- [ ] #4 Clicking or Entering a task row opens it in Tasks with the back link; Esc returns to the plan with the same row focused (test).
- [ ] #5 Screenshots of the Plans view in both themes are in the PR body.

## Context

- **Approved mockup (operator, 2026-12-14).** The operator walked through the mockup with the planner on 2026-12-13/14 and approved it: "Consider this mockup approved and implement those changes." Open `/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.ai-sdlc/artifacts/_drafts/desktop-mockup-2026-12-14/mockup.html` in a browser (sources `app.js`, `app.css`; screenshots in `shots/`). It is the reference for layout, wording and behaviour; where the mockup and this task differ, this task wins. Its data is sample data.
- **Knowledge store.** `cli-context query` for "desktop app navigation task detail board" returned no entries on 2026-12-14.
- **Source.** RFC-0066 section "3. The desktop app"; PRODUCT.md and DESIGN.md in `desktop-app/`; AISDLC-1603 (binding table, zoom, layout rules) and AISDLC-1604 (palette, `goTo`).
- **Plan.** Walkthrough changes 1-11, filed as AISDLC-1607 to AISDLC-1610 plus updates to AISDLC-1565 and AISDLC-1568.
