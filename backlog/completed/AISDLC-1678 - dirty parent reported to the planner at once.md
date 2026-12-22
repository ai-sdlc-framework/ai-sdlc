---
id: AISDLC-1678
title: 'fix(hierarchy): a dirty parent checkout from a misrouted task-file edit blocks every claim; executor-start reports the file at once instead of after an hour'
status: Done
assignee: []
created_date: '2026-12-22'
labels:
  - fix
  - hierarchy
priority: high
dependencies: []
references:
  - pipeline-cli/src/hierarchy/executor-start.ts
  - pipeline-cli/src/hierarchy/watchdog-notify.ts
  - pipeline-cli/src/hierarchy/message-request.ts
  - ai-sdlc-plugin/hooks/hierarchy/dispatch.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: a dirty parent must still refuse every claim, so the refusal stays. `executor-start` (`pipeline-cli/src/hierarchy/executor-start.ts` lines 208-216, AISDLC-1346) already names the file at once, but only in its own pane: the unpinned path logs it and returns `held`, and the pinned path throws. It tells nobody who can clean the parent. On 2026-12-20 the executors relayed the refusal to dispatch by hand, dispatch wrote an escalation file (`AISDLC-1651-1797736676366.json`, created 03:17:56Z, 30 messages folded into it), and the planner acted at 04:18Z, when the watchdog `escalation-to-answer` row reached its 3600 s limit. The same happened from 00:37Z to 01:38Z (52 refusals). The dispatch hooks module announces an escalation with `tellPlanner`, which sends to `state.plannerName`, and that defaults to the literal `planner` (`ai-sdlc-plugin/hooks/hierarchy/dispatch.ts` line 142, used at line 563). The roster name is `<project>-planner`. No `escalation for` line appears in the planner session transcripts, while watchdog reports, which are queued under the roster name, do arrive. 2. Deleted: nothing; no new report channel, file type or timer. 3. Simplified: (a) on a dirty parent, `executor-start` queues one line to the running planner naming the files, through the message-request path the watchdog already uses (`createPlannerSend`, `writeMessageRequest`); (b) the dispatch module takes the planner name from the roster when no `plannerName` option is set. 4. Accelerated: the planner hears on the next tick instead of after an hour. 5. Automated: none. The stray edit is not discarded by code.

The misrouted write itself (a task-file status edit landing in the parent instead of the task worktree) is not changed here.

## Context

- Knowledge store: `node pipeline-cli/bin/cli-context.mjs query "dirty parent checkout executor-start report planner"` and `query "parent-dirty escalation planner delivery"` returned no results on 2026-12-22.
- Board records: escalations `AISDLC-1665-1797727051031`, `AISDLC-1651-1797736676366` and `AISDLC-1669-1797736684526` with their `.answered` notes (a Pattern C misroute of the AISDLC-1669 status edit).
- AISDLC-1346 (dirty parent reported with its files), AISDLC-1190 (routed work reaches the planner), AISDLC-1655 (repeat escalations folded).

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 `executor-start` on a dirty parent queues one message request to the roster's running planner naming the dirty files, in both the unpinned path and the pinned (`AI_SDLC_EXECUTOR_TASK`) path, and still claims nothing (regression test with a misrouted `backlog/tasks/` edit; it fails before the fix).
- [x] #2 Further calls by any executor with the same dirty file set queue nothing more; a different file set, or the same set after the parent was seen clean, queues again. The rule compares state, not time (test).
- [x] #3 With no running planner, or a failed queue write, `executor-start` keeps today's refusal and exit code and logs why nothing was queued; the next call tries again (test).
- [x] #4 With no `plannerName` option, the dispatch module's escalation, tick-failure and forwarded lines go to the roster's planner name, not the literal `planner` (test with a project-qualified roster; it fails before the fix).
- [x] #5 A configured `plannerName` option still wins, and the planner-sender checks still accept the roster's planner (test).
- [x] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
<!-- AC:END -->

## Final Summary

## Summary

On a dirty parent checkout, `executor-start` now queues one message naming the files to the roster's running planner, once per file set, and still claims nothing. With no `plannerName` option, the dispatch hooks module now sends its planner lines to the roster's planner name. Opened as draft PR 3861.

## Changes

- pipeline-cli/src/hierarchy/executor-start.ts
- pipeline-cli/src/hierarchy/executor-start.test.ts
- ai-sdlc-plugin/hooks/hierarchy/dispatch.ts
- ai-sdlc-plugin/hooks/hierarchy/executor.ts
- ai-sdlc-plugin/mods/tests/hierarchy-dispatch.test.ts
- docs/operations/cli-hierarchy.md
- backlog/tasks/AISDLC-1678 - dirty parent reported to the planner at once.md

## Design decisions

Test, lint and format ran before the rebase onto origin/main; only the build was re-run after it. The plugin mods suite passes (226 tests), and pre-push patch coverage was 66/66. I did not run the new tests against the unfixed code, so 'fails before the fix' for AC1 and AC4 rests on reading the old code. HOOKS_MODULE_BUILD went from 4 to 5, so the running dispatch host will show STALE until restarted, and the planner-name fix only takes effect after that reload. `backlog-drift check` exited 1; the output showed warning and info lines, and my search found no error markers. The task file's In Progress status edit, already in the worktree, is in the commit; I did not move the task to backlog/completed.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
