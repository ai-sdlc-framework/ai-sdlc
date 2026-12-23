---
id: AISDLC-1694
title: "feat: one trace id per task run in logs, timings and board events"
status: In Progress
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

- [ ] #1 One claim gives one valid W3C trace id. The pipeline-cli steps and hook scripts of that run see the same `AI_SDLC_TRACE_ID` and a `TRACEPARENT` that contains it.
- [ ] #2 Two tasks claimed one after the other by the same fixed executor get different ids, and no record of the second task carries the first id.
- [ ] #3 `timings.jsonl`, orchestrator events, `gh-calls.jsonl` and `board-events.jsonl` records carry `traceId` when it is set, and are unchanged when it is not.
- [ ] #4 Existing readers of those files accept records with and without the field; a test covers both.
- [ ] #5 The PR body footer names the trace id, and a body without one still parses.
- [ ] #6 The local `runId` in `execute.ts` is replaced by the trace id.
- [ ] #7 A malformed `AI_SDLC_TRACE_ID` or `TRACEPARENT` is ignored and never fails a command.
