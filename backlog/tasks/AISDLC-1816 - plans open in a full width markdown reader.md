---
id: AISDLC-1816
title: 'feat(desktop-app): a plan opens in a full width markdown reader'
status: In Progress
assignee: []
created_date: '2026-12-27'
labels:
  - desktop-app
priority: high
dependencies:
  - AISDLC-1810
references:
  - desktop-app/src/views/RfcsView.tsx
  - desktop-app/src/views/Markdown.tsx
  - desktop-app/src/views/SafeText.tsx
  - desktop-app/DESIGN.md
---

## Description

**Problem.** On the Plans screen, "Read the full RFC" shows the plan as raw markdown source in a small monospace box with its own scrollbar, inside the narrow detail column. Tables and headings appear as pipes and marks. A plan is a long document and cannot be read this way.

**Cause.** `desktop-app/src/views/RfcsView.tsx` renders the text of `rfcs.show` through `SafeText`, which puts it in a `CodeBlock` with a limited width and height. The `Markdown` component is not used here. It also draws every heading at one size and has no tables, check boxes or nested lists.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the operator reads plans in the app to judge them, so the full text is the main content and not an extra. 2. Deleted: the raw text box and its scrollbar on this screen. 3. Simplified: one `Markdown` component for memories, tasks, decisions and plans. 4. Accelerated: nothing. 5. Automated: nothing.

- "Read the full plan" opens the document in the content area in place of the list, with a Back control that returns to the same plan and list position. The summary in the detail column stays as it is.
- The document is rendered as markdown in the normal text font at the reading measure. Wide tables and code may use the full width and scroll sideways in their own block.
- Extend `Markdown` with what plans use and AISDLC-1810 did not add: heading levels as real headings, tables, check boxes shown read-only, nested lists, block quotes and rules. A diagram source block is shown as code.
- Show an outline of the headings beside the text. A click moves to that section. It folds away in a narrow window.
- The frontmatter is not shown as source text.
- Load the whole document without a click. The content area is the only vertical scroll area.
- The component keeps making text nodes only: raw HTML stays visible text and no image or frame is loaded.
- It works the same for RFC files and for the backlog documents that AISDLC-1801 added.

## Acceptance Criteria

- [ ] #1 A plan opens in the content area, and Back returns to the same plan and list position (test).
- [ ] #2 Headings of different levels, tables, check boxes, nested lists and block quotes are rendered as such (test).
- [ ] #3 The outline lists the headings in order, and a click moves focus to the section (test).
- [ ] #4 A document longer than one read is shown whole, without a click (test).
- [ ] #5 The frontmatter block is not shown (test).
- [ ] #6 Raw HTML, a script tag and an image in a plan create no such element (test).
- [ ] #7 An RFC and a backlog document both open in the reader (test).
- [ ] #8 In a browser at 1280 by 800, RFC-0071 and the longest RFC in `spec/rfcs/` show no vertical scroll area inside the document. The pull request has a screenshot of each.
- [ ] #9 The reader opens, scrolls and closes from the keyboard (test).
- [ ] #10 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Operator feedback in the planner session, 2026-12-27, with a screenshot of RFC-0071.
- **Related.** AISDLC-1810 does the same for memories and extends the shared component first, so this task waits for it.
- **Knowledge store.** `cli-context query` returned no entries for the desktop app topics on 2026-12-27.
- **Control.** Read-only display. It weakens no check.
