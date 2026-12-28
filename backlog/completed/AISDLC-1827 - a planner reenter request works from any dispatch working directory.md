---
id: AISDLC-1827
title: 'fix(hooks): a planner reenter request works from any dispatch working directory'
status: Done
assignee: []
created_date: '2026-12-27'
labels:
  - plugin
  - hierarchy
priority: medium
dependencies: []
references:
  - ai-sdlc-plugin/hooks/hierarchy/dispatch.ts
  - pipeline-cli/src/hierarchy/dispatch-caller.ts
---

## Description

**Problem.** On 2026-12-27 the planner sent `reenter 4248 --executor-round --note-file <path>`. The dispatch host replied `refused; the working directory is not the main checkout` and told the planner to send the same line again. The dispatch process and its session registry entry both had the main checkout as working directory. The same command run by the planner in the main checkout succeeded at once.

**Cause.** `runReenter` in `ai-sdlc-plugin/hooks/hierarchy/dispatch.ts` calls `cli-dispatch reenter` with the board directory only. `$.process.run` gets no working directory, so the child can start in another one, and `checkDispatchCaller` compares `--work-dir`, else the child's working directory, with the main checkout. The helper `workDirArgs` was written for exactly this check, and the module uses it in one other call but not here. Which directory the child had was not recorded.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the location check stops commands from a stray checkout and stays; the host knows its project directory, so it should state it. 2. Deleted: nothing. 3. Simplified: the existing helper is used in the second place. 4. Accelerated: a routed PR is retried on the first request. 5. Automated: a test covers the argument.

- `runReenter` passes `...workDirArgs(state)` to `cli-dispatch reenter`.
- Do not change `checkDispatchCaller`, the accepted roles or the accepted `reenter` line.
- Bump `HOOKS_MODULE_BUILD`, as the documentation requires for a change in this folder.

## Acceptance Criteria

- [x] #1 A test shows that a `reenter` request from the planner runs `cli-dispatch reenter` with `--work-dir <project directory>` and the board directory.
- [x] #2 A test shows that a request read from the stored queue after a tick passes the same argument.
- [x] #3 A `reenter` line that itself contains `--work-dir` is still refused.
- [x] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Planner session of 2026-12-27, PR #4248 (AISDLC-1810).
- **Related.** AISDLC-1488 and AISDLC-1498 added the request; AISDLC-1481 lets the planner run the PR form itself, which is the workaround; AISDLC-1453 fixed the same refusal for the reconciler.
- **Knowledge store.** `cli-context query` was run on 2026-12-27; no entry is cited.

## Final Summary

`runReenter` passes `--work-dir <project directory>` to `cli-dispatch reenter`, so the caller check no longer depends on the child's working directory. `HOOKS_MODULE_BUILD` is 10. The host must be reloaded to use the change.
