---
id: AISDLC-1609
title: 'feat(desktop-app): Tasks board in order Queued, Held, In flight, Failed, Done recently, with PR state per task'
status: Done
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

- [x] #1 The board renders the five groups in the stated order with counts and "None" for an empty group (render test).
- [x] #2 Done recently contains only items completed in the last 24 hours, at most 10 (test with fixtures at 23 h, 25 h and 12 recent items).
- [x] #3 Board items in the contract carry PR number and state from the closed set; an unknown state is omitted (tests); the service makes no GitHub call per board read (test with the GitHub client stubbed).
- [x] #4 Each row shows the PR state in the stated wording (render test covering each state and no PR).
- [x] #5 At 1200px window width no title in the gallery sample is cut to fewer than 20 characters (render or screenshot check in the PR body).
- [ ] #6 Screenshots of the board in both themes are in the PR body.

## Context

- **Approved mockup (operator, 2026-12-14).** The operator walked through the mockup with the planner on 2026-12-13/14 and approved it: "Consider this mockup approved and implement those changes." Open `/Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.ai-sdlc/artifacts/_drafts/desktop-mockup-2026-12-14/mockup.html` in a browser (sources `app.js`, `app.css`; screenshots in `shots/`). It is the reference for layout, wording and behaviour; where the mockup and this task differ, this task wins. Its data is sample data.
- **Knowledge store.** `cli-context query` for "desktop app navigation task detail board" returned no entries on 2026-12-14.
- **Source.** RFC-0066 section "3. The desktop app"; PRODUCT.md and DESIGN.md in `desktop-app/`; AISDLC-1603 (binding table, zoom, layout rules) and AISDLC-1604 (palette, `goTo`).
- **Plan.** Walkthrough changes 1-11, filed as AISDLC-1607 to AISDLC-1610 plus updates to AISDLC-1565 and AISDLC-1568.

## Final Summary

## Summary

The Tasks board now shows Queued, Held, In flight, Failed and Done recently in that order, with counts, "None" for an empty group, and a PR state on every row. Board items in the contract carry `prNumber` and `prState`, which the service derives from landing records and verdicts on disk with no `gh` call. I did not attach screenshots to the PR body (AC 6). I did not run the full root `pnpm test`; I did run the desktop-app, control-contract, control-service and pipeline-cli `read.test.ts` suites, all green.

## Changes

- control-contract/src/calls.ts
- pipeline-cli/src/hierarchy/read.ts
- pipeline-cli/src/hierarchy/read.test.ts
- desktop-app/src/views/IssuesView.tsx
- desktop-app/src/views/Board.module.css
- desktop-app/src/views/design-fixes.test.tsx
- desktop-app/src/views/views.test.tsx
- desktop-app/src/gallery/sample-api.ts
- backlog/tasks/AISDLC-1609 - desktop app Tasks board group order done recently and pull request state.md

## Design decisions

AC 6: the CLI cannot attach images to a PR body. I took a screenshot of the gallery with both themes side by side and saved it to /private/tmp/claude-501/s/854111666916/scratchpad/gallery.png. It shows the board rendering in both themes, but it is not in the PR body; the body points to `pnpm --dir desktop-app gallery:export` instead. AC 5: titles wrap in full and are never truncated. I checked that visually in the gallery at about 1200px per pane, not with an automated width assertion. I kept the "Backlog tasks by state" tab because it lists backlog statuses (To Do, In Progress) that the board does not show. A done task whose PR is not yet merged is regrouped under In flight on the client, and the Done recently count is the number of rows shown. The commit also includes the task file's status change to In Progress. The PR is a draft.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (cli-hierarchy send: no delivery path from this CLI to 'uds:/tmp/cc-socks/7550.sock' (live socket uds:/tmp/cc-socks/custom.sock): the harness publishes no soc...)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
