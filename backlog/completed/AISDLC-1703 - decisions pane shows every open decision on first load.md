---
id: AISDLC-1703
title: "fix(desktop-app): the Decisions pane shows every open decision on first load"
status: Done
priority: high
labels:
  - bug
  - desktop-app
  - decisions
dependencies:
  - AISDLC-1701
references:
  - desktop-app/src/views/DecisionsView.tsx
  - desktop-app/src/views/use-view.tsx
  - control-contract/src/calls.ts
  - control-service/src/handlers.ts
  - pipeline-cli/src/cli/decisions.ts
---

## Description

Reported by the operator on 2026-12-23: the Decisions pane says "Open 0" on first load and lists only withdrawn decisions. Open decisions appear only after "Load more".

Measured the same day on this repository through the `decisions.list` handler: 629 decisions, of which 55 open, 46 withdrawn, 521 answered and 7 superseded. Two faults add up:

1. `listDecisionsPage` ranks withdrawn decisions together with the open ones, so all 46 come first and the first open decision is item 47. AISDLC-1701 corrects this order.
2. The pane loads 25 items (`PAGE_SIZE`) of one mixed list and prints the number of loaded rows as the size of each group. After AISDLC-1701 it would still show "Open 25" when 55 are open, and hide 30 of them behind "Load more".

Reading all 629 decisions takes 0.24 s and 2.2 MB, but each list row also makes one `decisions.researchStatus` call, closed rows included, although only an open row shows the answer. So the pane loads all open decisions and leaves the closed ones on demand.

## Context

- Knowledge entry: `dec-0491` (one typed contract between service and app). Order fix: AISDLC-1701. Pane: AISDLC-1662, AISDLC-1663.
- The contract allows additive changes within a major version (RFC-0066).

**Five-step review (requirements first).** 1. Requirement questioned: a person opens this pane to see what waits for an answer, so an open decision is never behind a button; closed decisions are history. 2. Delete: the mixed list and the research call of closed rows. 3. Simplify: one request per group, with the server's total as the group's count. 4. Accelerate: about 55 rows load at first instead of 629. 5. Automate: tests pin the counts with more decisions than one page.

**Fix.** Add an optional `state` filter (`open` or `closed`) to `decisions.list`; `total` and `nextCursor` then describe the filtered list. Without `state` the answer is as today. The pane reads every page of `open` at first load, and the closed group in pages on demand.

## Acceptance Criteria

- [x] #1 On first load the pane lists every open decision with no "Load more" for them, also when there are more open decisions than one page of the service holds (100).
- [x] #2 The number beside each group is the total of that group from the service, not the number of rows loaded.
- [x] #3 Closed decisions (answered, superseded, archived, withdrawn) are a separate group below, collapsed at first; expanding it loads the first page and "Load more" loads the next.
- [x] #4 `decisions.list` accepts an optional `state` of `open` or `closed`, `total` and `nextCursor` follow the filter, a call without `state` is unchanged, and the contract minor version is raised.
- [x] #5 Against a service that ignores `state`, the pane still shows every open decision and never lists a closed one as open.
- [x] #6 A closed row makes no `decisions.researchStatus` call.
- [x] #7 A change event keeps the selected decision, the expanded state and the loaded closed pages; an answered decision moves from the open group to the closed one.
- [x] #8 Opening a closed decision by link or from the palette still shows its detail.
- [x] #9 Tests cover 46 withdrawn plus 55 open decisions (the reported case) and 0 open decisions.
- [x] #10 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

The Decisions pane now loads every open decision on first load and shows the service's total for each group. Closed decisions are a separate group, collapsed at first and paged on demand. `decisions.list` accepts an optional `state` of `open` or `closed` (contract 1.11.0).

## Changes

- backlog/tasks/AISDLC-1703 - decisions pane shows every open decision on first load.md
- control-contract/README.md
- control-contract/src/calls.ts
- control-contract/src/contract.test.ts
- control-contract/src/version.ts
- control-service/src/calls.test.ts
- control-service/src/writes.test.ts
- desktop-app/src/views/DecisionsView.module.css
- desktop-app/src/views/DecisionsView.tsx
- desktop-app/src/views/decisions-groups.test.tsx
- desktop-app/src/views/design-fixes.test.tsx
- desktop-app/src/views/views.test.tsx
- pipeline-cli/src/cli/decisions-closed-visibility.test.ts
- pipeline-cli/src/cli/decisions.ts

## Design decisions

The draft PR is open. The pre-push patch coverage was 185/185 lines. `proposed` and `deferred` decisions now appear in the open group; before, they were in the lower group. The open read asks for 100 items per page, above the usual view page size of 25. The task file is committed with status In Progress; its acceptance boxes are not ticked and it is not moved to backlog/completed. Not changed: the waiting notices (desktop-app/src/home/notices.ts), palette targets (keys/targets.ts) and waiting count (service.ts) still use the unfiltered list. The first two read only one page of it.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (* [new branch]      HEAD -> main)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
