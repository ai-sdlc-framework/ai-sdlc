---
id: AISDLC-1686
title: 'fix(desktop-app): draw the selected decision row without the 2px inset stripe the newer design detector rejects'
status: To Do
assignee: []
created_date: '2026-12-22'
labels:
  - fix
  - desktop-app
priority: medium
dependencies: []
references:
  - desktop-app/src/views/DecisionsView.module.css
  - desktop-app/DESIGN.md
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: `DESIGN.md` (line 370) asks only that a selected row take the Selected tint; the stripe is extra. 2. Delete the stripe. 3. Simplify: no replacement decoration. 4. Accelerate: PR #3816 stops failing on it. 5. Automate: the detector already gates it.

**Cause.** PR #3816 raises `impeccable` 4.9.2 to 4.13.19, which reports `[side-tab] .row[aria-current='true'] - inset box-shadow 2px stripe` at `DecisionsView.module.css` line 81. The rule is `box-shadow: inset var(--focus-ring-width) 0 0 var(--color-accent);` (line 83), beside `background: var(--color-surface-selected)` (line 82).

The fix lands on `main` without the version bump.

## Context

- Knowledge store: `node pipeline-cli/bin/cli-context.mjs query "impeccable design detector side-tab"` returned no results on 2026-12-22.
- PR #3816.

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The `box-shadow` line is removed; the selected row keeps the Selected tint and differs from a hovered row in both themes.
- [ ] #2 `impeccable detect src` in `desktop-app` reports nothing with 4.9.2 and with 4.13.19 (the PR body gives both results); no ignore comment or config is added.
- [ ] #3 Keyboard focus on a row stays visible.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
<!-- AC:END -->
