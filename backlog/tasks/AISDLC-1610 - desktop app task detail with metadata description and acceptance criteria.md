---
id: AISDLC-1610
title: 'feat(desktop-app): task detail - metadata on top, description, acceptance criteria and every body section'
status: To Do
assignee: []
created_date: '2026-12-14'
labels:
  - rfc-0066
  - desktop-app
  - control-service
dependencies:
  - AISDLC-1609
references:
  - desktop-app/src/views/IssuesView.tsx
  - control-contract/src/calls.ts
  - pipeline-cli/src/backlog/reader.ts
  - desktop-app/src/gallery/sample-api.ts
priority: high
dispatchable: true
---

## Description

**Five-step review (requirements first).** *Question:* selecting a task shows one text line; the operator needs the task itself: what it is, what it waits on, whether it is human-only and why, and how far its acceptance criteria are met. The contract passes frontmatter extras untyped and no task body at all. *Delete:* no editing (RFC-0066: creating or editing a task is not built). *Simplify:* render the task file's own fields and sections in file order; no per-field special views beyond those listed. *Accelerate / Automate:* type the frontmatter keys the backlog already uses rather than adding calls.

**Scope (walkthrough changes 9, 10 and 11).** The mockup's AISDLC-1574 sample shows a real task file rendered in full.

1. **Header:** id, status badge, title, the board's short state and age.
2. **Metadata on top**, in a bordered property grid under the title (cells wrap to the width): Status (the file's status), Priority, Pull request (state as in AISDLC-1609), Dispatch ("automatic" or "human only"), Plan (RFC id and title, opens the plan), Depends on (each id with its status dot, each opens that task), Assignee (or "unassigned"), and Parent task and Milestone only when the file has them. A footer row under the grid: label chips; created / updated / completed dates; drift status when the file has it; a collapsed "n references" disclosure listing `references:` and, when present, `permittedExternalPaths` ("may write to").
3. **Notice:** when the file has `blocked.reason` and/or `dispatchable: false`, one notice above the description in the held colour: "Blocked. <reason>" and "Human only: <dispatchableReason>".
4. **Body:** Description rendered as Markdown (paragraphs, lists, bold, inline code; no raw HTML); **Acceptance criteria** as read-only checkboxes (not radio buttons), each with its `#n` and the heading count "n of m met"; then every other `##` section in file order (Context, Final Summary, Verification, Notes...).
5. **Status sections** after the body stay as today (AISDLC-1568 adds verdict, escalation, log tail and session).
6. Plan and Depends-on links use the AISDLC-1607 navigation helper with a back link; in-app links use the accent colour, never the browser's default link style.
7. Contract: `backlog.show` returns the typed frontmatter fields above (assignee, references, created_date, updated_date, completed_date, milestone, parent_task_id/parentTaskId, dispatchable, dispatchableReason, blocked.reason, permittedExternalPaths, drift_status) and the body as an ordered list of sections, with acceptance criteria parsed into number, checked and text. Size-bounded; a missing field is absent, never defaulted to a value the file does not state.

## Acceptance Criteria

- [ ] #1 `backlog.show` returns the typed fields and the ordered sections with parsed acceptance criteria for a fixture task that has every field, and for one with only the required fields (tests); the response has a size bound.
- [ ] #2 The detail renders the property grid, the footer row and the references disclosure for both fixtures; absent optional fields render no empty cell (render tests).
- [ ] #3 Acceptance criteria render as checkboxes (role checkbox, read-only) with `#n` and "n of m met" (test).
- [ ] #4 The blocked and human-only notice renders for `blocked.reason` and for `dispatchable: false` (tests).
- [ ] #5 Markdown renders paragraphs, lists, bold and inline code, and escapes raw HTML (test with a `<script>` line).
- [ ] #6 Plan and Depends-on links open their items with the back link (test).
- [ ] #7 Screenshots of the AISDLC-1574-like fixture detail in both themes are in the PR body.

## Context

- **Approved mockup (operator, 2026-12-14).** The operator walked through the mockup with the planner on 2026-12-13/14 and approved it: "Consider this mockup approved and implement those changes." Open `/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.ai-sdlc/artifacts/_drafts/desktop-mockup-2026-12-14/mockup.html` in a browser (sources `app.js`, `app.css`; screenshots in `shots/`). It is the reference for layout, wording and behaviour; where the mockup and this task differ, this task wins. Its data is sample data.
- **Knowledge store.** `cli-context query` for "desktop app navigation task detail board" returned no entries on 2026-12-14.
- **Source.** RFC-0066 section "3. The desktop app"; PRODUCT.md and DESIGN.md in `desktop-app/`; AISDLC-1603 (binding table, zoom, layout rules) and AISDLC-1604 (palette, `goTo`).
- **Plan.** Walkthrough changes 1-11, filed as AISDLC-1607 to AISDLC-1610 plus updates to AISDLC-1565 and AISDLC-1568.
