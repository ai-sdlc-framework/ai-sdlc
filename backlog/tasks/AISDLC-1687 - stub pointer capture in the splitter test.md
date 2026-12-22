---
id: AISDLC-1687
title: 'test(desktop-app): stub setPointerCapture in the splitter drag test so it passes on jsdom 31'
status: To Do
assignee: []
created_date: '2026-12-22'
labels:
  - desktop-app
  - test
priority: medium
dependencies: []
references:
  - desktop-app/src/views/decisions-split.test.tsx
  - desktop-app/src/design/components/Splitter.tsx
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the test checks drag widths, not the DOM's pointer capture. 2. Delete: nothing. 3. Simplify: stub in this test only; `Splitter.tsx` is right for real browsers. 4. Accelerate: PR #3820 stops failing on it. 5. Automate: none.

**Cause.** PR #3820 raises `jsdom` 27.4.0 to 31.3.0, which implements `setPointerCapture`. `Splitter.tsx` line 139 calls it on `pointerdown`; the test sends a `MouseEvent` with no active pointer, so it throws `NotFoundError: No active pointer with the given id (0)`, the drag never starts, and "follows a drag" fails at line 144 (540, expected 400).

`components.test.tsx` line 48 uses `??=` for `hasPointerCapture`; `??=` would not replace jsdom 31's method, and jsdom 27 has none to spy on, so assign the stub and restore it after the test.

## Context

- Knowledge store: `node pipeline-cli/bin/cli-context.mjs query "jsdom pointer capture test"` returned no results on 2026-12-22.
- PR #3820; AISDLC-1632 (Splitter).

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 `decisions-split.test.tsx` stubs `setPointerCapture` for the drag test and restores the prototype afterwards; no product file changes.
- [ ] #2 The test passes with jsdom 27 and with jsdom 31 (the PR body gives both runs), with no unhandled error.
- [ ] #3 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
<!-- AC:END -->
