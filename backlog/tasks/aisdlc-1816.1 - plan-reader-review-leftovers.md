---
id: AISDLC-1816.1
title: 'fix(desktop-app): close the minor review findings of the plan reader'
status: To Do
assignee: []
created_date: '2026-12-28'
labels:
  - desktop-app
priority: low
dependencies:
  - AISDLC-1816
references:
  - desktop-app/src/views/RfcsView.tsx
  - desktop-app/src/keys/panes.ts
---

## Description

**Problem.** The reviews of PR #4289 (AISDLC-1816) approved the plan reader and left minor findings open. A hostile or very large document can stall or blank the window, and two keyboard or focus paths do not behave as expected.

**Cause.** The block parser in `markdown-parse.ts` recurses without a depth limit and pads each table row to the header width without a bound. `navItems` in `panes.ts` skips `hidden` rows but not rows hidden by CSS. `RfcsView` saves `document.activeElement` for focus return, which WebKit does not set on a mouse click. `readWhole` in `PlanReader.tsx` reports each failed read as "not found" and does not check that the offset advances.

## Fix

Five-step: the requirement is that opening any plan stays responsive and keeps the reader's place; nothing is deleted; the parser and reader get small bounds and checks in place; no speed-up or automation.

- Cap block quote and list nesting depth and show deeper content as plain text.
- Require the table delimiter row to have the header's cell count, and cap padded cells.
- Return focus to the control that was clicked.
- Leave CSS-hidden outline rows out of keyboard navigation.
- Stop a read whose `nextOffset` does not advance, and give a failed later read its own message.
- Remove the duplicate `.checkbox` rule in `TaskDetail.module.css`.

## Acceptance Criteria

- [ ] #1 A document with 100000 nested quote marks renders without an error (test).
- [ ] #2 A table whose delimiter row does not match its header is shown as text, and a wide header with many short rows creates a bounded number of cells (test).
- [ ] #3 After a plan is opened by a click that does not focus the button, Back focuses that button (test).
- [ ] #4 With the outline folded, the keyboard navigation list has no outline entry (test).
- [ ] #5 A read that returns the same offset ends with an error, and a failed later read does not say the plan was not found (test).
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
