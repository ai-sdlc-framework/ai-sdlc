---
id: AISDLC-1481
title: "The planner may run cli-dispatch reenter --executor-round on a PR routed to it"
status: Done
priority: medium
labels:
  - pipeline-cli
  - hierarchy
  - bug
dependencies: []
references:
  - pipeline-cli/src/cli/dispatch.ts
  - pipeline-cli/src/hierarchy/dispatch-caller.ts
  - pipeline-cli/src/hierarchy/reconcile-lock.ts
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
- [x] #1 From the planner session in the main checkout, `cli-dispatch reenter <pr> --executor-round` passes the caller check and queues the executor round; the landing history records `reenteredBy: <planner name>`.
- [x] #2 From the planner, `reenter <pr>` without `--executor-round`, `--developer-round`, and a task-id target stay refused with today's message; an executor session is refused for every form.
- [x] #3 The `requeue` grant refusal still applies to the planner call; a planner call while `reconcile.lock` is held waits or is refused naming the holder, never runs concurrently.
- [x] #4 `docs/operations/cli-hierarchy.md` (Planner session reference) documents the planner's no-match action; Vitest covers #1-#3; `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

Rebased the AISDLC-1481 branch onto origin/main and lease-pushed it to the existing draft PR #3219. The planner may now run `cli-dispatch reenter <pr> --executor-round`. That form holds reconcile.lock while it runs and is refused, naming the holder, while a reconcile pass holds the lock. The requeue grant check still applies, and every other reenter form plus every executor call keeps the dispatch-only refusal.

## Changes

- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1481/docs/operations/cli-hierarchy.md
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1481/pipeline-cli/src/cli/dispatch.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1481/pipeline-cli/src/cli/dispatch.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1481/pipeline-cli/src/dispatch/resume.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1481/pipeline-cli/src/dispatch/resume.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1481/pipeline-cli/src/execute-pipeline.resume.test.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1481/pipeline-cli/src/hierarchy/open-pr-limit.ts
- /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1481/pipeline-cli/src/hierarchy/open-pr-limit.test.ts

## Design decisions

This round only rebased the commit from round 1 (d55a2614a, now 2668e08ca); the code is unchanged. The DEC-0463 escalation from round 1, where format:check failed on .ai-sdlc/decisions/evidence/DEC-0457.json, is fixed on main by #3222. After the rebase, format:check passes with no governance-path edit, so DEC-0463 can be closed with no action. The untracked DEC-0463 event file in the worktree matched the copy on main byte for byte, so I deleted it to let the rebase run. One design choice for reviewers: the executor's resume authority (resume.ts authoriseResume) now also accepts a resume block whose resumedBy names a planner-role roster session. Without that, the executor would refuse a round the planner queued. The task-file status edit (To Do to In Progress) is left uncommitted in the worktree for the orchestrator. One stash entry tagged aisdlc-1481-taskstatus from an earlier round is still on the shared stack (SHA abb964fb7); I left it alone.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (task class: no task file path; using uncategorized)
- `pnpm lint` — passed (clock-discipline: OK (240 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
