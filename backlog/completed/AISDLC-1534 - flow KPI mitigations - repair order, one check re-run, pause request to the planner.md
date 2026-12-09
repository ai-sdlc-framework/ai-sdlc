---
id: AISDLC-1534
title: "flow KPI mitigations: oldest stuck PRs first, one re-run of a failed required check, pause request to the planner (RFC-0063, phase 4)"
status: Done
priority: medium
labels:
  - pipeline-cli
  - hierarchy
  - flow-kpi
  - phase-4
dependencies:
  - AISDLC-1533
references:
  - spec/rfcs/RFC-0063-flow-kpis-and-agent-accountability.md
  - pipeline-cli/src/hierarchy/dispatch-loop.ts
  - pipeline-cli/src/hierarchy/hold.ts
  - pipeline-cli/src/hierarchy/planner-notify.ts
  - pipeline-cli/src/cli/hierarchy.ts
  - ai-sdlc-plugin/commands/operator-dispatch.md
  - docs/operations/cli-hierarchy.md
---

## Description

RFC-0063 phase 4, "Mitigations": the actions the dispatch owner may take for an open breach episode, and the two it must hand to the planner.

**Dispatch alone (OQ-1).** Without the planner, dispatch may take exactly two actions, each recorded on the episode:
1. **Move the oldest stuck PRs to the front of the repair queue** for as long as the episode is open. Landing and repair before claiming (the existing tick order) is kept.
2. **Re-run a failed required check once** per PR head. A second failure on the same head is not re-run. This is not a workaround for a dependency limit: it is not used when the recorded cause is an external dependency, and it adds no throttle, sleep or spacing (DEC-0433).

The list is closed: the module exports exactly these two ids and a test pins them. This list stays separate from the gap watchdog's repair catalogue (AISDLC-1526), with its own owner.

**To the planner.** Splitting or re-prioritising tasks (a review-backlog or task-too-large cause) goes to the planner as a request in the episode record, delivered through the existing planner notice.

**Pause (OQ-3).** Dispatch never pauses claims. When it judges a pause would help it asks the planner in the episode record; the planner may set the existing board hold (`cli-hierarchy hold`) with the episode id in the reason. A pause is never requested when the recorded cause is an external dependency. The hold's role guard is unchanged, no new pause mechanism is built, and no code sets or lifts a hold for a KPI. When the episode closes, its closing notice tells the planner if a hold naming that episode is still set.

## Context

No knowledge entries matched (`cli-context query "kpi time to land breach episode operator-dispatch model"`). Source: RFC-0063 (flow KPIs with accountable owners), all six Open Questions resolved by the operator on 2026-12-07 (PR #3345) and Signed Off in PR #3347; the resolutions this task implements are restated above.

## Acceptance Criteria
- [x] #1 The mitigation module exports exactly two action ids, and a test fails when one is added or removed without updating the pinned list.
- [x] #2 With an open episode and the reorder action recorded, the oldest stuck task PRs are repaired first; when the episode closes the order returns to normal; landing and repair still run before claims (tests).
- [x] #3 A failed required check is re-run once per PR head and never a second time for the same head; it is refused when the episode's cause is external dependency (tests).
- [x] #4 Each action taken is appended to the episode record with the PRs it touched (tests).
- [x] #5 A split, re-prioritise or pause request is written to the episode and delivered to the planner once; a pause request is refused when the cause is external dependency (tests).
- [x] #6 No code path sets or lifts the board hold for a KPI episode, and the hold role guard is unchanged (test); the closing notice names a hold whose reason carries the episode id when one is still set (test).
- [x] #7 `ai-sdlc-plugin/commands/operator-dispatch.md` and `docs/operations/cli-hierarchy.md` list the two actions, the requests that go to the planner and the pause rule.
- [x] #8 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

Fixed the 2 failing node --test cases in ai-sdlc-plugin/commands/operator-dispatch.test.mjs. The mitigation section in operator-dispatch.md had a heading with a task id and pushed the file past its 80-line limit. I replaced the heading and sub-lists with two dense bullets that still list the two actions, the planner requests and the pause rule.

## Changes

- ai-sdlc-plugin/commands/operator-dispatch.md

## Design decisions

The gate command now passes. run-gate-tests reports 220 pass and 0 fail. rfc:check, dark-code:check, parity:check, git-env-hygiene:check, lint:publishable and knowledge:check all pass. This was a commit-only round: I did not rebase, push or open a PR.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (239 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
