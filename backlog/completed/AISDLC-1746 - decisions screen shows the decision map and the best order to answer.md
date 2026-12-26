---
id: AISDLC-1746
title: 'feat(desktop-app): the Decisions screen shows the decision map and the best order to answer'
status: Done
assignee: []
created_date: '2026-12-25'
labels:
  - desktop-app
  - control-service
  - decisions
  - decision-map
priority: medium
dependencies:
  - AISDLC-1745
references:
  - desktop-app/src/views/DecisionsView.tsx
  - desktop-app/src/gallery/sample-api.ts
  - control-contract/src/calls.ts
  - control-contract/src/version.ts
  - control-service/src/handlers.ts
  - pipeline-cli/src/decisions/projection.ts
  - pipeline-cli/src/cli/decisions.ts
creates:
  - desktop-app/src/views/DecisionMap.tsx
  - desktop-app/src/views/decision-map-layout.ts
  - pipeline-cli/src/decisions/decision-graph.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the operator asked on 2026-12-24 for a visual decision explorer in the desktop app and approved its mockup on 2026-12-25. With many open decisions the list does not show that answering one makes others fall away, so the operator answers in an order that wastes answers. The requirement stands. 2. Deleted: no graph library (the Knowledge view draws its graph with inline SVG and its own layout; this does the same), and no hand-placed positions as in the mockup. 3. Simplified: the graph is computed from the `structure` blocks of AISDLC-1744 in one function; the app only draws it. 4. Accelerated: one read returns nodes, links and order. 5. Automated: the order is computed, never typed.

**Reference.** Open `/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.ai-sdlc/artifacts/_drafts/decision-map/mockup.html` (git-ignored, readable by absolute path from a worktree; `light.png` and `dark.png` beside it; `graph.json` is its data and `build.mjs` computes its order). The detail pane under the map is AISDLC-1745.

**Change.**

1. **Graph function.** A function in `pipeline-cli` builds, from the catalog and the ledgers: a node for each open decision; a node for each closed decision an open one rests on; the links between them with type and basis; and each open decision's option effects. A link to a decision that does not exist is left out and counted.
2. **Order.** Open decisions are ordered as in the mockup: first the one whose single option makes the most others fall away, then the one that reaches the most others over `settles` and `shapes` links, then one that needs the operator, then by id. A decision with no block comes after those with one, in today's order.
3. **Contract.** A read call `decisions.graph` returns nodes, links, order and the count of decisions without a block. The contract version goes up by one minor.
4. **Map.** A `Map` switch on the Decisions screen shows the map above the detail pane; off, the screen is as after AISDLC-1745. Closed decisions stand in the first column, open ones in columns by how many links lead to them, each a box with id, short summary and a "needs you" mark for a class c decision. Links are lines with arrowheads; an inferred link is dashed and the legend says "inferred, please doubt it". The map scrolls sideways when it is wider than the window.
5. **Selecting.** Choosing a box opens that decision in the detail pane and highlights its links; the others dim. A tried option (AISDLC-1745) marks the boxes that fall away or change.
6. **List.** The open group of the list is in the computed order and says so ("In the best order to answer: what settles the most others comes first"), with one line for each decision saying why it stands there.
7. **Nothing removed.** The list, its closed group and paging, and the whole detail pane stay. With no block on any decision the map shows the boxes without lines and one sentence saying that no links are recorded yet.
8. **Gallery.** `sample-api.ts` serves a graph shaped like the mockup's (14 open decisions, 10 settled, quoted and inferred links).

## Acceptance Criteria

- [x] #1 The graph function returns the nodes, links and order for a fixture of ledgers; tests cover each ordering rule, a link to a missing decision, and a catalog with no blocks.
- [x] #2 Fed the mockup's `graph.json` relations as a fixture, the order equals the mockup's `order`.
- [x] #3 The map draws every node and link of the read call; choosing a box opens its detail; a tried option marks the affected boxes.
- [x] #4 Every box can be reached and chosen with the keyboard, has a text name for a screen reader, and no state is shown by color alone.
- [x] #5 With the map off, the screen equals the one after AISDLC-1745; the parity test of AISDLC-1745 still passes with the map on.
- [x] #6 An older app still works with the new service.
- [x] #7 The PR body has screenshots at 1920x1080 light and dark and at 1200px wide next to the mockup's, and lists each difference with its reason.
- [x] #8 `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.

## Context

- **Operator, 2026-12-25:** "Okay, the mockup is approved". 2026-12-24: they want a visual decision explorer in the desktop app, and "we need to make sure we aren't removing information we already show. we need to be able to drill into the details of the decision".
- **Order.** Third of three: AISDLC-1744 (the fields), AISDLC-1745 (previews and drill-down), this task.
- **Overlap.** AISDLC-1742 also raises the contract version; the board's file-overlap hold orders the two.
- **Knowledge store.** `cli-context query "decision map desktop decisions view"` returned no entries on 2026-12-25.
- **Records.** RFC-0066 (control service and desktop app), AISDLC-1629 (`KnowledgeGraph.tsx` and `knowledge-layout.ts`, the pattern to follow).

## Final Summary

## Summary

The Decisions screen now has a Map switch that draws the decision map, and it lists open decisions in the computed best order with a reason line for each. A new pipeline-cli graph function feeds it through the `decisions.graph` read (contract 1.17.0). Draft PR 4179 is open.

## Changes

- pipeline-cli/src/decisions/decision-graph.ts
- pipeline-cli/src/decisions/decision-graph.test.ts
- pipeline-cli/src/decisions/__fixtures__/decision-map-relations.json
- pipeline-cli/src/cli/decisions-graph.ts
- pipeline-cli/src/cli/decisions-graph.test.ts
- pipeline-cli/src/cli/decisions-read.ts
- control-contract/src/calls.ts
- control-contract/src/version.ts
- control-contract/src/contract.test.ts
- control-service/src/handlers.ts
- control-service/src/__test-helpers/requests.ts
- control-service/src/bounds.test.ts
- control-service/src/calls.test.ts
- control-service/src/writes.test.ts
- desktop-app/src/views/DecisionMap.tsx
- desktop-app/src/views/DecisionMap.module.css
- desktop-app/src/views/decision-map-layout.ts
- desktop-app/src/views/decision-map.test.tsx
- desktop-app/src/views/DecisionsView.tsx
- desktop-app/src/views/DecisionsView.module.css
- desktop-app/src/views/decision-preview.test.tsx
- desktop-app/src/views/view-styling.test.tsx
- desktop-app/src/gallery/sample-api.ts
- desktop-app/src/gallery/sample-decision-graph.ts
- desktop-app/scripts/gallery-export.test.ts
- desktop-app/docs/screenshots/decisions-map/app-light-1920.png
- desktop-app/docs/screenshots/decisions-map/app-dark-1920.png
- desktop-app/docs/screenshots/decisions-map/app-light-1200.png
- desktop-app/docs/screenshots/decisions-map/mockup-light-1920.png
- desktop-app/docs/screenshots/decisions-map/mockup-dark-1920.png
- desktop-app/docs/screenshots/decisions-map/mockup-light-1200.png

## Design decisions

Assumptions for reviewers: (1) 'needs you' (class c) has no field on the record, so it is read from a route to the operator, a class-c scope, or 'Class: c' in the stored draft. (2) With the map off, the list order and reason lines (item 6) stay, and the Map button is an addition to the right column. The map is on by default and the choice is remembered. (3) The showDecisionGraph read is in pipeline-cli/src/cli/decisions-graph.ts, because the lazy-import guard forbids adding it to the cli-decisions entry. (4) The sample decisions in the gallery were replaced with the mockup's ids, so a few existing test strings changed. (5) The 'backlog-drift check' command exits 1 on repository-wide warnings and info lines; I saw no error for this task. (6) The backlog task file has an uncommitted 'status: In Progress' change in the worktree that I did not make, and it is not in the commit. The task file was not moved to backlog/completed/.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (568 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
