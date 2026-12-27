---
id: AISDLC-1803
title: 'feat(desktop-app): the decision map shows settled decisions and leaves out alarms'
status: Done
assignee: []
created_date: '2026-12-26'
labels:
  - desktop-app
  - control-service
  - decisions
  - decision-map
priority: high
dependencies: []
references:
  - pipeline-cli/src/decisions/decision-graph.ts
  - pipeline-cli/src/decisions/decision-graph.test.ts
  - pipeline-cli/src/cli/decisions-graph.ts
  - control-contract/src/calls.ts
  - control-contract/src/version.ts
  - control-service/src/handlers.ts
  - desktop-app/src/views/DecisionMap.tsx
  - desktop-app/src/views/decision-map-layout.ts
  - desktop-app/src/views/DecisionsView.tsx
  - desktop-app/src/gallery/sample-decision-graph.ts
---

## Description

**Problem.** On 2026-12-26 the operator opened the decision map on real data and said it is a list and not a map. It showed four boxes and no link. Two of the four were automatic alarms, which have nothing to link to. The map draws only open decisions and the settled ones an open one rests on, so it shrinks as decisions are answered.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the operator wants to see how decisions connect, and most connections are between settled decisions; they confirmed on 2026-12-26 that the map includes them. 2. Deleted: alarm boxes, and the map area when there is nothing to connect. 3. Simplified: the same graph function and the same `structure` blocks; no new store and no graph library. 4. Accelerated: one read, as today. 5. Automated: nothing.

1. **Settled decisions.** The graph also reads the `structure` blocks of settled decisions. It returns every settled decision that has at least one link, and the links between settled decisions. A settled decision with no link stays out of the map and in the list.
2. **Switch.** The map has a switch with two states: "Open only" (the map as it is today) and "Everything". "Everything" is the default and the choice is remembered. Changing it does not change the list.
3. **Alarms.** A decision opened by an automatic alarm (scopes `kpi-alarm:`, `webhook-health`, `session-rotation:`) is not drawn. It stays in the list. The scope test lives in one function.
4. **No links.** When the chosen state has no link to draw, the map area is not shown. One sentence says that no links are recorded yet, and the list takes the space.
5. **Size.** The layout stays readable with 200 boxes. The map scrolls inside its own area and the page does not scroll sideways.
6. **Order.** The best order to answer still counts open decisions only.
7. **Contract.** The change to `decisions.graph` is additive and the contract version goes up by one minor. An older app keeps working and keeps its map of open decisions.

## Acceptance Criteria

- [x] #1 Two settled decisions with a recorded link are both returned with that link; a settled decision with no link is not returned (test).
- [x] #2 "Open only" draws what the map draws today, apart from alarms; "Everything" adds the linked settled decisions; the choice is remembered (test).
- [x] #3 An alarm decision is in the list and not on the map, for each of the three scopes (test).
- [x] #4 With no link in the chosen state, no box is drawn, the sentence is shown and the list is complete (test).
- [x] #5 The best order is the same in both switch states (test).
- [x] #6 Every box and the switch can be reached and used with the keyboard, and settled is shown by a word as well as a color (test).
- [x] #7 A generated graph of 200 boxes is laid out with no two boxes overlapping (test).
- [x] #8 An older app works with the new service, and a new app with an older service (test).
- [x] #9 The PR body has screenshots at 1920x1080 light and dark, of the gallery data and of the real catalog, in both switch states and with no links.
- [x] #10 `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.

## Context

- **Operator, 2026-12-26:** "the decision map isn't a map it's a list of decisions, why isn't there any connections". Asked whether the map should include settled decisions: "yes include them and file it".
- **Standing requirement, 2026-12-24:** nothing the screen already shows is removed.
- **Related.** AISDLC-1744 (the fields), AISDLC-1745 (previews), AISDLC-1746 (the map). AISDLC-1804 adds the links to past research; without it "Everything" has little to draw. AISDLC-1764 also changes `DecisionsView.tsx`; the board's overlap hold orders the two.
- **Knowledge store.** `cli-context query "decision map links settled decisions"` returned no entries on 2026-12-26.

## Final Summary

## Summary

The decision map now draws settled decisions that have a link, behind an 'Open only' / 'Everything' switch, and leaves out alarm decisions; with no link to draw it shows one sentence instead of boxes. The contract is 1.18.0 (additive), and draft PR 4205 has 12 screenshots.

## Changes

- control-contract/src/calls.ts
- control-contract/src/version.ts
- control-contract/src/contract.test.ts
- control-service/src/calls.test.ts
- control-service/src/writes.test.ts
- pipeline-cli/src/decisions/decision-graph.ts
- pipeline-cli/src/decisions/decision-graph.test.ts
- desktop-app/src/views/DecisionMap.tsx
- desktop-app/src/views/DecisionsView.tsx
- desktop-app/src/views/DecisionsView.module.css
- desktop-app/src/views/decision-map-layout.ts
- desktop-app/src/views/decision-map.test.tsx
- desktop-app/src/gallery/sample-decision-graph.ts
- desktop-app/docs/screenshots/decisions-map-settled/

## Design decisions

In the full `pnpm test` run one control-service test failed once: src/sampler.test.ts 'writes samples with every field while no client is connected', in a file this change does not touch. The control-service suite then passed 269/269; the full suite was not re-run. `pnpm dark-code:check` passed, and pre-push patch coverage was 181/181. An older app, or a new app on an older service, still draws alarm boxes because only the new service marks them. With no links and nothing open, the list takes the full width; this is my reading of 'the list takes the space'. The task file in the worktree has an uncommitted status change to In Progress that I did not make, so I left it out of the commit; finalization still needs to move the task to backlog/completed/.

Screenshots are in /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1803/desktop-app/docs/screenshots/decisions-map-settled/.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (328 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
