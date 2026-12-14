---
id: AISDLC-1604
title: 'feat(desktop-app): Cmd+K "go to anything" palette'
status: In Progress
assignee: []
created_date: '2026-12-13'
labels:
  - rfc-0066
  - desktop-app
dependencies:
  - AISDLC-1603
references:
  - desktop-app/src/App.tsx
  - desktop-app/src/menu.ts
  - desktop-app/DESIGN.md
  - desktop-app/PRODUCT.md
priority: medium
dispatchable: true
---

## Description

**Five-step review (requirements first).** *Question:* the keyboard model of AISDLC-1603 reaches every view and item, but jumping to a known id (`DEC-0504`, `AISDLC-1566`, an RFC) still means picking a project, a view and scrolling; PRODUCT.md principle 3 and the "keyboard-first" brand commitment make a direct jump worth having. The operator put it in its own task rather than in AISDLC-1603 (planner `/impeccable shape` session, 2026-12-13). *Delete:* no fuzzy ranking library, no recent-items history, no actions in the palette (navigation only). *Simplify:* one dialog that filters a list built from data the app already loads. *Accelerate / Automate:* it registers in the binding table of AISDLC-1603, so the `?` sheet and the app menu list it without extra work.

**Scope.**

1. Cmd+K (Ctrl+K on Windows and Linux), registered in the AISDLC-1603 binding table as a Cmd shortcut (active everywhere, the terminal included), opens a dialog with one text field and a result list.
2. Targets: projects, the eight menu entries of the current project, and items by id or title: decisions, RFCs, board tasks and issues. Items come from the service calls the views already use; no new control-service call. A target that is not loaded yet is not invented; the list says which kinds it searched.
3. Matching: case-insensitive substring on id and title; exact id match first, then id prefix, then title. Each row shows kind, id in monospace, title and project.
4. Up/Down move, Enter goes (opens project, view and the item's detail, focus as in AISDLC-1603's Enter), Escape closes and returns focus. Single-key shortcuts do not fire while the field has focus.
5. Dialog follows DESIGN.md overlays (focus trapped, maximum height, both themes).

## Acceptance Criteria

- [ ] #1 Cmd+K opens the palette from any pane, the terminal included; it appears in the `?` sheet and the app menu from the binding table.
- [ ] #2 Typing `DEC-0504` and Enter opens that decision's detail in its project with focus inside it (render test with the gallery sample data).
- [ ] #3 Results show kind, monospace id, title and project; exact id first; Escape returns focus to where it was.
- [ ] #4 No new control-service call and no change to the contract package.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass; the AISDLC-1600/1602 checks (contrast, no literal style values, CSP, detect) still pass.

## Context

- **Knowledge store.** `cli-context query "desktop app keyboard shortcuts focus terminal"` returned no entries on 2026-12-13.
- **Source.** Operator in the planner session, 2026-12-13: "go with defaults" on the shape question, whose default was "file the palette as its own follow-up task".
- **Sequencing.** After AISDLC-1603 (it needs the binding table and the focus rules).
