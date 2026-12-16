---
id: AISDLC-1639
title: 'fix(desktop-app): the Knowledge view search box stretches to fill the tree column when the store is empty'
status: Done
assignee: []
created_date: '2026-12-15'
labels:
  - desktop-app
  - rfc-0066
priority: medium
dependencies: []
references:
  - desktop-app/src/views/KnowledgeView.tsx
  - desktop-app/src/views/KnowledgeView.module.css
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: on 2026-12-15 the operator sent a screenshot of the Knowledge view on a project with an empty knowledge store (ai-sdlc-enterprise, "0 entries"): the "Search entries" box is a tall rectangle filling most of the tree column, with its hint text "Search entries" centred vertically. Confirmed in code: `KnowledgeView.module.css` has `.tree input { flex: 1 1 0; min-width: 0; }`, meant for the search field inside the horizontal `<Toolbar role="search">` of the populated view. In `EmptyStore` (`KnowledgeView.tsx`, about line 406) the disabled `TextField` is a direct child of `.tree`, a `flex-direction: column` container, so the same rule makes it grow vertically. The requirement stands. 2. Deleted: the descendant selector that reaches the empty-state field. 3. Simplified: the empty state renders its search field the same way as the populated view (inside the same `Toolbar`, disabled), or the rule is scoped to the toolbar, whichever is less code. 4. Accelerated: none. 5. Automated: a test that both states use the same search field container.

## Acceptance Criteria

- [x] #1 In the empty state the search field has the normal one-line height and sits where it does in the populated view; it stays disabled.
- [x] #2 A view test asserts the empty-state search field is inside the same search toolbar container as the populated view (or the CSS rule no longer matches a field that is a direct child of `.tree`).
- [x] #3 The PR body shows the Knowledge view with an empty store and with entries, at 1920x1080 light and dark, next to the operator's 2026-12-15 screenshot, and lists every remaining difference with its reason.
- [x] #4 Only token colours and sizes from `desktop-app/src/design/tokens.css`; `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.

## Context

- **Knowledge store.** `cli-context query "knowledge view search"` returned no entries on 2026-12-15.
- **Operator, 2026-12-15:** "when the knowledge store is empty the search entities box is broken", with the screenshot.
- **Records.** RFC-0066 (desktop app), the approved mockup `/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.ai-sdlc/artifacts/_drafts/desktop-mockup-2026-12-14/mockup.html#menu=Knowledge` for layout and wording.

## Final Summary

## Summary

With an empty knowledge store, the Knowledge view search field is now one line high. Both states render the same SearchBar toolbar; in the empty state the field is disabled and has no Search button. A view test covers this, and draft PR #3689 is open with screenshots.

## Changes

- desktop-app/src/views/KnowledgeView.tsx
- desktop-app/src/views/views.test.tsx
- desktop-app/docs/screenshots/knowledge-empty-search/operator-2026-12-15.png
- desktop-app/docs/screenshots/knowledge-empty-search/empty-1920-dark.png
- desktop-app/docs/screenshots/knowledge-empty-search/empty-1920-light.png
- desktop-app/docs/screenshots/knowledge-empty-search/entries-1920-dark.png
- desktop-app/docs/screenshots/knowledge-empty-search/entries-1920-light.png

## Design decisions

`pnpm dark-code:check` also passed. No CSS changed. The empty-state field spans the column (311px against 231px with entries) because it has no Search button. This follows the approved mockup and the existing test that asserts no button; position and 32px height are the same in both states. Screenshots come from the real app components with a stubbed service in headless Chromium, not the Tauri shell. The PR includes the operator's screenshot, which shows the project name AI-SDLC-ENTERPRISE, as AC3 asks for it. The task file in the worktree has an uncommitted status change (To Do to In Progress) that was there before my commit; I left it unstaged. The task file has not been moved to backlog/completed/.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (at process.processTicksAndRejections (node:internal/process/task_queues:103:5))
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
