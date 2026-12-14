---
id: AISDLC-1609
title: 'feat(desktop-app): Tasks board in order Queued, Held, In flight, Failed, Done recently, with PR state per task'
status: In Progress
assignee: []
created_date: '2026-12-14'
labels:
  - rfc-0066
  - desktop-app
  - control-service
dependencies:
  - AISDLC-1607
references:
  - desktop-app/src/views/IssuesView.tsx
  - control-contract/src/calls.ts
  - control-service/src
  - desktop-app/src/gallery/sample-api.ts
priority: high
dispatchable: true
---

## Description

**Five-step review (requirements first).** *Question:* the board shows only a task id and a Show button, in the order Failed, Held, In flight, Queued, Done (latest 5), and a task's pull request appears only as a URL inside a joined text line. The operator wants the flow order and the PR state at a glance. *Delete:* the joined " | " text line and the Show/Hide toggle; the separate "Backlog tasks by state" tab stays only if it still adds something the board lacks, otherwise remove it. *Simplify:* one row shape for every group. *Accelerate / Automate:* PR state comes with the board items, not a second call per row.

**Scope (walkthrough change 8).**

1. Groups in this order: **Queued**, **Held**, **In flight**, **Failed**, **Done recently**. Each heading shows its count; an empty group shows "None". Done recently = tasks landed in the last 24 hours, at most 10, with the heading hint "last 24 hours, up to 10". Held includes held PRs as today.
2. Row: status badge (queued is an outlined grey badge; "in flight" replaces "running"), monospace id, title, PR state, age. PR state reads `no PR`, `#N checks running`, `#N checks failing` (failed colour), `#N checks green`, `#N armed` (delivered, waits for ai-sdlc/pr-ready) or `#N merged`. A delivered task stays under In flight until its PR merges. Titles must stay readable at 1920 and at the 1200px minimum width: if the row is too narrow, put the PR state on a second line under the title rather than truncating the title to a few characters.
3. Selecting a row opens the detail on the right (list/detail split); this task keeps the existing detail content, AISDLC-1610 replaces it.
4. Contract: board items carry the PR number and a PR state from the closed set above, alongside the existing `prUrl`. The service derives it from data it already reads (verdicts, landing records, `gh` data the dispatch reconciler already caches); no new per-row GitHub call. If a state cannot be known it is omitted, never guessed.

## Acceptance Criteria

- [ ] #1 The board renders the five groups in the stated order with counts and "None" for an empty group (render test).
- [ ] #2 Done recently contains only items completed in the last 24 hours, at most 10 (test with fixtures at 23 h, 25 h and 12 recent items).
- [ ] #3 Board items in the contract carry PR number and state from the closed set; an unknown state is omitted (tests); the service makes no GitHub call per board read (test with the GitHub client stubbed).
- [ ] #4 Each row shows the PR state in the stated wording (render test covering each state and no PR).
- [ ] #5 At 1200px window width no title in the gallery sample is cut to fewer than 20 characters (render or screenshot check in the PR body).
- [ ] #6 Screenshots of the board in both themes are in the PR body.

## Context

- **Approved mockup (operator, 2026-12-14).** The operator walked through the mockup with the planner on 2026-12-13/14 and approved it: "Consider this mockup approved and implement those changes." Open `/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.ai-sdlc/artifacts/_drafts/desktop-mockup-2026-12-14/mockup.html` in a browser (sources `app.js`, `app.css`; screenshots in `shots/`). It is the reference for layout, wording and behaviour; where the mockup and this task differ, this task wins. Its data is sample data.
- **Knowledge store.** `cli-context query` for "desktop app navigation task detail board" returned no entries on 2026-12-14.
- **Source.** RFC-0066 section "3. The desktop app"; PRODUCT.md and DESIGN.md in `desktop-app/`; AISDLC-1603 (binding table, zoom, layout rules) and AISDLC-1604 (palette, `goTo`).
- **Plan.** Walkthrough changes 1-11, filed as AISDLC-1607 to AISDLC-1610 plus updates to AISDLC-1565 and AISDLC-1568.
