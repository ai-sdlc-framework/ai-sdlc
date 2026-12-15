---
id: AISDLC-1639
title: 'fix(desktop-app): the Knowledge view search box stretches to fill the tree column when the store is empty'
status: To Do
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

- [ ] #1 In the empty state the search field has the normal one-line height and sits where it does in the populated view; it stays disabled.
- [ ] #2 A view test asserts the empty-state search field is inside the same search toolbar container as the populated view (or the CSS rule no longer matches a field that is a direct child of `.tree`).
- [ ] #3 The PR body shows the Knowledge view with an empty store and with entries, at 1920x1080 light and dark, next to the operator's 2026-12-15 screenshot, and lists every remaining difference with its reason.
- [ ] #4 Only token colours and sizes from `desktop-app/src/design/tokens.css`; `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.

## Context

- **Knowledge store.** `cli-context query "knowledge view search"` returned no entries on 2026-12-15.
- **Operator, 2026-12-15:** "when the knowledge store is empty the search entities box is broken", with the screenshot.
- **Records.** RFC-0066 (desktop app), the approved mockup `/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.ai-sdlc/artifacts/_drafts/desktop-mockup-2026-12-14/mockup.html#menu=Knowledge` for layout and wording.
