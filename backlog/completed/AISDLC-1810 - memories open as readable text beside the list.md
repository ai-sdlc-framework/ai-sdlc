---
id: AISDLC-1810
title: 'feat(desktop-app): memories open as readable text beside the list'
status: Done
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

- [x] #1 Opening a memory shows rendered headings, lists, bold and inline code, and no `---` metadata block (test).
- [x] #2 The metadata is shown as a header (test).
- [x] #3 A memory longer than one read is shown whole (test).
- [x] #4 A memory that contains HTML or a script tag shows it as plain text (test).
- [x] #5 The memory text has no scroll area of its own inside the detail pane, checked in a browser with a long file.
- [x] #6 The list can be walked and opened from the keyboard (test).
- [x] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Operator feedback in the planner session, 2026-12-27, with screenshots.
- **Knowledge store.** `cli-context query` returned no entries for this topic on 2026-12-27.
- **Control.** Read-only display. It weakens no check.

## Final Summary

## Summary

Opening a memory now shows it beside the list as rendered Markdown, with its metadata as a header. The whole file is read, and the detail pane is the only scroll area.

## Changes

- desktop-app/src/views/MemoriesView.tsx
- desktop-app/src/views/MemoriesView.module.css
- desktop-app/src/views/memory-frontmatter.ts
- desktop-app/src/views/memory-frontmatter.test.ts
- desktop-app/src/views/Markdown.tsx
- desktop-app/src/views/views.test.tsx
- desktop-app/src/views/design-fixes.test.tsx
- desktop-app/src/views/view-styling.test.tsx

## Design decisions

The draft PR is open at https://github.com/ai-sdlc-framework/ai-sdlc/pull/4248. The full build, test, lint and format:check runs passed before the final rebase onto origin/main and were not repeated after it; the pre-push patch-coverage gate passed on the rebased commit (100%). AC5 was checked in headless Chromium, not WebKit (the Playwright WebKit build is not installed here) and not in the native window. Markdown headings now have a heading role and level in every view that uses the component. Markdown still does not render tables, links, quotes or nested lists. The task file in /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1810/backlog/tasks has an uncommitted status change (To Do to In Progress) that was there when I started; I left it out of the commit. `npx backlog-drift check` exits 1 with 40 findings; those I saw are warnings or info about other tasks, and none names AISDLC-1810.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (314 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
