---
id: AISDLC-1481
title: "The planner may run cli-dispatch reenter --executor-round on a PR routed to it"
status: In Progress
priority: medium
labels:
  - pipeline-cli
  - hierarchy
  - bug
dependencies: []
references:
  - pipeline-cli/src/cli/dispatch.ts
  - pipeline-cli/src/hierarchy/dispatch-caller.ts
  - pipeline-cli/src/hierarchy/open-pr-limit.ts
  - docs/operations/cli-hierarchy.md
---

## Description

Operator ruling (2026-11-29, planner session): option A for no-match PRs. The planner may run `cli-dispatch reenter <pr> --executor-round`. Option B (a red required check counts as real-failure while `ai-sdlc/pr-ready` is not red, preferred by the ai-sdlc-enterprise planner) was not chosen.

Problem: the reconciler routes a `no-match` PR to the planner (`reconcile.ts` ~65, `'no-match': 'route-to-planner'`), but the planner cannot act on it. `cli-dispatch reenter` runs `checkDispatchCaller` with the default roles (`dispatch.ts` ~1895-1906; `dispatch-caller.ts` ~92 "default the dispatch session only"), so a planner call is refused, and the dispatch session is module-driven and does not take planner messages as instructions. Cases: enterprise #181 (ENT-16.1, only their operator could reenter from the dispatch pane); this repo's #3141 sat 44h with reenter failing. Same shape as AISDLC-1110 (`restart` admits the planner through `allowedRoles`).

The role check is a mistake guard (its own header says it is not authentication), and no decision record makes reenter dispatch-only, so admitting the planner for this one form loosens no recorded control. The `requeue` grant check (`dispatch.ts` ~1909-1915) stays.

**Five-step review (requirements first).**
1. Question: the requirement is "a PR the reconciler routes to the planner can be acted on by the planner". Dispatch-only exists to stop executors and stray board dirs, both still refused.
2. Delete: nothing.
3. Simplify: for a non-reconciler `reenter` call with `--executor-round` and a PR target, pass `allowedRoles: ['operator-dispatch', 'planner']` to `checkDispatchCaller`; every other reenter form keeps the default. `reenteredBy` records the planner's roster name. The call takes `<board>/reconcile.lock` for its duration so it never runs inside a reconcile pass.
4. Accelerate: none.
5. Automate: tests below.

## Acceptance Criteria
- [ ] #1 From the planner session in the main checkout, `cli-dispatch reenter <pr> --executor-round` passes the caller check and queues the executor round; the landing history records `reenteredBy: <planner name>`.
- [ ] #2 From the planner, `reenter <pr>` without `--executor-round`, `--developer-round`, and a task-id target stay refused with today's message; an executor session is refused for every form.
- [ ] #3 The `requeue` grant refusal still applies to the planner call; a planner call while `reconcile.lock` is held waits or is refused naming the holder, never runs concurrently.
- [ ] #4 `docs/operations/cli-hierarchy.md` (Planner session reference) documents the planner's no-match action; Vitest covers #1-#3; `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
