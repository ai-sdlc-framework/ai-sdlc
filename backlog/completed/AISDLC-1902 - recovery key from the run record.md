---
id: AISDLC-1902
title: 'refactor(pipeline-cli): the recovery key comes from the run record and record-agent is removed'
status: Done
assignee: []
created_date: '2026-12-29'
labels:
  - pipeline-cli
  - hierarchy
  - removal
  - rfc-0072
priority: medium
dependencies:
  - AISDLC-1901
assumes: [RFC-0072]
references:
  - spec/rfcs/RFC-0072-agent-run-history.md
  - ai-sdlc-plugin/commands/executor.md
  - pipeline-cli/src/cli/dispatch.ts
  - pipeline-cli/src/dispatch/sessions.ts
  - pipeline-cli/src/dispatch/session-reaper.ts
  - pipeline-cli/src/dispatch/complete.ts
  - pipeline-cli/src/next-step/session.ts
  - pipeline-cli/src/next-step/ship.ts
  - pipeline-cli/src/kpi/stages.ts
  - docs/operations/dispatched-session-decisions.md
  - docs/operations/kpi.md
---

## Description

**Problem.** The agent id that resumes a killed developer subagent is saved by a model that follows an instruction in `executor.md`. The file it writes, `.ai-sdlc/dispatch/sessions/<task>.session.json`, is one per task, so a new round overwrites the last. The run record of AISDLC-1901 holds the same id, written by code.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a killed subagent must still be resumable, so the key stays and its writer changes. 2. Deleted: the `record-agent` command, its instruction and the session file. 3. Simplified: one source for the key. 4. Accelerated: one model step less per task. 5. Automated last: resuming stays a judgement call.

- `cli-dispatch sessions` reads the run record: task, run, developer agent id, whether the run is open, and the resume hint. The worktree comes from the board manifest while the claim or its snapshot exists.
- Remove `record-agent` from `cli/dispatch.ts` and the "Record the recovery key" step from `executor.md`.
- Then remove the session file: `recordAgentSession`, `markSessionOutcome`, `reapStaleSessions`, the writes in `next-step/session.ts` and `ship.ts`, `update-session-state.sh`, and the fallback in `kpi/stages.ts`, which also reads the claim heartbeat. Search for every other reader first. If one still needs the file, keep that part and name the reader in the PR body.
- Keep the cancel signal and `requeueStaleInflight`, which have other uses.
- Update the recovery section of `dispatched-session-decisions.md`, the reaper section of `cli-hierarchy.md`, and `kpi.md`.

## Acceptance Criteria

- [x] #1 `cli-dispatch sessions` prints the developer agent id of an open run from the record, with no session file present (test).
- [x] #2 After a second round it prints the agent of the newest run (test).
- [x] #3 `record-agent` is an unknown command and `executor.md` does not name it (test).
- [x] #4 No code writes `*.session.json`, or the PR body names the reader that still needs it.
- [x] #5 The KPI stage split gives the same result for a task with a fresh claim heartbeat (existing tests), and a cancel signal still stops a run (existing test).
- [x] #6 `pnpm build && node pipeline-cli/bin/cli-verify.mjs`, `pnpm lint` and `pnpm format:check` pass.

## Context

- **Authority.** RFC-0072, all five open questions answered by the planner on 2026-12-28 (DEC-0738 to DEC-0742); signed off by the operator on 2026-12-29 (#4437).
- **Source.** RFC-0072, five-step review item 2 and implementation phase 1.
- **State on main (2026-12-29).** `record-agent` is the only command that creates a session file. The retired parallel command was the other source (AISDLC-763).
- **Knowledge store.** `cli-context query "run history record transcript reader"` returned no entry on 2026-12-29.

## Final Summary

## Summary

`cli-dispatch sessions` now reads the developer agent id from the run record, showing the newest run of each task. `record-agent`, the per-task session file, its reaper and its heartbeat shell helper are removed; the cancel signal and requeue are kept.

## Changes

- ai-sdlc-plugin/commands/executor.md
- ai-sdlc-plugin/scripts/heartbeat.test.mjs
- ai-sdlc-plugin/scripts/lib/update-session-state.sh
- codex-plugin/scripts/lib/update-session-state.sh
- backlog/tasks/AISDLC-1902 - recovery key from the run record.md
- docs/operations/cli-hierarchy.md
- docs/operations/dispatched-session-decisions.md
- docs/operations/kpi.md
- pipeline-cli/src/cli/dispatch.ts
- pipeline-cli/src/cli/dispatch.test.ts
- pipeline-cli/src/cli/lazy-imports.test.ts
- pipeline-cli/src/dispatch/complete.ts
- pipeline-cli/src/dispatch/index.ts
- pipeline-cli/src/dispatch/session-reaper.ts
- pipeline-cli/src/dispatch/session-reaper.test.ts
- pipeline-cli/src/dispatch/sessions.ts
- pipeline-cli/src/dispatch/sessions.test.ts
- pipeline-cli/src/kpi/stages.ts
- pipeline-cli/src/kpi/stages.test.ts
- pipeline-cli/src/next-step/next-step.ts
- pipeline-cli/src/next-step/session.ts
- pipeline-cli/src/next-step/session.test.ts
- pipeline-cli/src/next-step/ship.ts
- pipeline-cli/src/runs/view.ts
- pipeline-cli/src/workflow/execute-host.ts
- scripts/clock-baseline.json

## Design decisions

Draft PR. `sessions` no longer prints a per-subagent transcript path, because the run record has none; `cli-runs transcript <run> --agent <id>` reads it. `spec/schemas/dispatch-session.v1.schema.json` and its generated copy in `reference` now describe a file nothing writes; they are left in place and their only tests were removed with `sessions.test.ts`. The removed session helpers are also gone from the pipeline-cli public exports. The task file drops its reference to the deleted `update-session-state.sh` so the backlog drift check passes; it was not moved to `backlog/completed/`.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (9773 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
