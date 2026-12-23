---
id: AISDLC-1694
title: "feat: one trace id per task run in logs, timings and board events"
status: Done
priority: medium
labels:
  - observability
dependencies: []
assumes:
  - RFC-0071
references:
  - reference/src/log/file-log.ts
  - pipeline-cli/src/hierarchy/executor-start.ts
  - pipeline-cli/src/hierarchy/gh-calls.ts
  - pipeline-cli/src/telemetry/timings.ts
  - pipeline-cli/src/dispatch/unland.ts
  - pipeline-cli/src/steps/11-push-and-pr.ts
---

## Description

Nothing ties together the records that the dispatch, executor and pipeline processes write about one task run. The shared log (AISDLC-1691) already reads `AI_SDLC_TRACE_ID` from the environment, but nothing sets it. This is RFC-0071 phase 3.

## Context

- RFC-0071, "Trace id". DEC-0575 adds no OpenTelemetry SDK, so the id is a plain value in the environment and in records.
- `reference/src/log/file-log.ts` accepts the id only as 32 lowercase hex characters.
- A session that is already running cannot receive a new environment variable. A dynamic executor serves one task, so its id can be set when the session is launched. A fixed executor claims several tasks in one session and needs another way to pass the id to the commands it starts.
- Knowledge store: no entry for this topic (`cli-context query`, 2026-12-23).

**Five-step review (requirements first).** 1. Requirement questioned: one key must join the records of a run; live distributed tracing is not needed. 2. Delete: the local `runId` in `execute.ts` goes, because the trace id replaces it. 3. Simplify: one optional field, and readers ignore fields they do not know. 4. Accelerate: a run is found by one id instead of by comparing timestamps. 5. Automate: the id is minted by the claim path, never by a person or a model.

**Fix.** Mint a W3C trace id once per task run and export it as `AI_SDLC_TRACE_ID` and `TRACEPARENT`. Record it with the claim, so that a resumed or re-entered run can state its own id and the id of the run before it. Add an optional `traceId` to the records listed below.

## Acceptance Criteria

- [x] #1 One claim gives one valid W3C trace id. The pipeline-cli steps and hook scripts of that run see the same `AI_SDLC_TRACE_ID` and a `TRACEPARENT` that contains it.
- [x] #2 Two tasks claimed one after the other by the same fixed executor get different ids, and no record of the second task carries the first id.
- [x] #3 `timings.jsonl`, orchestrator events, `gh-calls.jsonl` and `board-events.jsonl` records carry `traceId` when it is set, and are unchanged when it is not.
- [x] #4 Existing readers of those files accept records with and without the field; a test covers both.
- [x] #5 The PR body footer names the trace id, and a body without one still parses.
- [x] #6 The local `runId` in `execute.ts` is replaced by the trace id.
- [x] #7 A malformed `AI_SDLC_TRACE_ID` or `TRACEPARENT` is ignored and never fails a command.

## Final Summary

## Summary

Each board claim now mints a W3C trace id, which pipeline-cli commands, plugin hooks and the gh shim export or record. Timings, orchestrator events, gh-calls and board events carry an optional traceId, the PR body footer names it, and the runId in orchestrator/src/execute.ts is replaced by it. Draft PR 3907 is open.

## Changes

- reference/src/log/trace.ts
- reference/src/log/trace.test.ts
- reference/src/log/index.ts
- reference/src/core/generated-schemas.ts
- pipeline-cli/src/telemetry/claim-trace.ts
- pipeline-cli/src/telemetry/claim-trace.test.ts
- pipeline-cli/src/telemetry/timings.ts
- pipeline-cli/src/cli/command-span.ts
- pipeline-cli/src/cli/dispatch.ts
- pipeline-cli/src/cli/hierarchy.ts
- pipeline-cli/src/dispatch/board.ts
- pipeline-cli/src/dispatch/types.ts
- pipeline-cli/src/dispatch/supervisor.ts
- pipeline-cli/src/dispatch/unland.ts
- pipeline-cli/src/dispatch/retire-landed.ts
- pipeline-cli/src/hierarchy/executor-start.ts
- pipeline-cli/src/hierarchy/gh-calls.ts
- pipeline-cli/src/hierarchy/session-env.ts
- pipeline-cli/src/hierarchy/tick-watchdog.ts
- pipeline-cli/src/orchestrator/events.ts
- pipeline-cli/src/steps/11-push-and-pr.ts
- orchestrator/src/execute.ts
- ai-sdlc-plugin/hooks/lib/trace-env.js
- ai-sdlc-plugin/hooks/*.js (15 hook scripts)
- spec/schemas/dispatch-manifest.v1.schema.json
- spec/schemas/orchestrator-events.v1.schema.json
- vitest.git-env.setup.mjs
- scripts/clock-baseline.json

## Design decisions

The full test, lint, format and build runs were done before the rebase; the rebase brought in only backlog filing commits. The pre-push patch coverage gate passed at 95.69%. The task file /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1694/backlog/tasks/AISDLC-1694 - one trace id per task run.md has an uncommitted change that was there before my work; I did not commit it or move it to completed/. A dynamic executor gets its id from the claim, not at session launch. Records written where no board claim exists have no traceId. The claim lookup rule is implemented in pipeline-cli, in the hooks library (tested side by side) and in short form in the gh shim.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
