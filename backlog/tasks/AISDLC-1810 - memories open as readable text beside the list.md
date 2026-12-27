---
id: AISDLC-1810
title: 'feat(desktop-app): memories open as readable text beside the list'
status: In Progress
assignee: []
created_date: '2026-12-27'
labels:
  - desktop-app
priority: high
dependencies: []
references:
  - desktop-app/src/views/MemoriesView.tsx
  - desktop-app/src/views/Markdown.tsx
  - desktop-app/src/views/SafeText.tsx
  - desktop-app/src/views/DecisionsView.tsx
  - desktop-app/DESIGN.md
---

## Description

**Problem.** Opening a memory shows its raw source, with the metadata block and the markdown marks, in a small monospace box that has its own scrollbar. The box uses about a third of the row width. The operator cannot read a memory comfortably.

**Cause.** `MemoryText` in `desktop-app/src/views/MemoriesView.tsx` renders the file through `SafeText`, which puts multi-line text in a `CodeBlock`. That block is limited to the reading measure in monospace and to 24rem in height.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the reader wants the content of a memory, not its file source. 2. Deleted: the inner scroll box and the repeated file name on each button. 3. Simplified: reuse the `Markdown` component and the list and detail split of the Decisions screen. 4. Accelerated: nothing. 5. Automated: nothing.

- Show the list on the left and the selected memory on the right, with the draggable splitter that the Decisions screen uses.
- Render the body with the `Markdown` component in the normal text font. Extend that component with tables, links, italics and block quotes if the memory files use them. It must keep rendering text nodes only, never raw HTML.
- Show the metadata (name, type, description, file) as a short header above the body, not as source text.
- The detail pane is the only scroll area for the text. The whole file loads without a click, also when it is longer than one 16 KB read.
- The list row is the control that opens the memory, by click and by keyboard.

## Acceptance Criteria

- [ ] #1 Opening a memory shows rendered headings, lists, bold and inline code, and no `---` metadata block (test).
- [ ] #2 The metadata is shown as a header (test).
- [ ] #3 A memory longer than one read is shown whole (test).
- [ ] #4 A memory that contains HTML or a script tag shows it as plain text (test).
- [ ] #5 The memory text has no scroll area of its own inside the detail pane, checked in a browser with a long file.
- [ ] #6 The list can be walked and opened from the keyboard (test).
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Operator feedback in the planner session, 2026-12-27, with screenshots.
- **Knowledge store.** `cli-context query` returned no entries for this topic on 2026-12-27.
- **Control.** Read-only display. It weakens no check.
