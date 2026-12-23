---
id: RFC-0071
title: Local-first observability for every ai-sdlc process, one trace per task run
status: Signed Off
lifecycle: Signed Off
author: 'Dominique Legault'
created: 2026-12-20
updated: 2026-12-23
targetSpecVersion: v1alpha1
requires: []
assumes: [RFC-0024, RFC-0051, RFC-0063, RFC-0064, RFC-0066]
runtimeEvidence: []
requiresDocs:
  - operator-runbook
deferredDocs: true
---

# RFC-0071: Local-first observability for every ai-sdlc process, one trace per task run

**Status:** Signed Off, Engineering + Operator (v0.2, 2026-12-23): all seven Open Questions are answered, six by the planner under DEC-0468 (DEC-0574 to DEC-0579) and OQ-5 by the operator.
**Lifecycle:** Signed Off (Engineering + Operator, 2026-12-23)
**Author:** Dominique Legault
**Created:** 2026-12-20
**Updated:** 2026-12-23
**Target Spec Version:** v1alpha1

## Summary

From the operator direction of 2026-12-20 ("add observability into the application, we
should have had these from the beginning"). Today, when something goes wrong, the platform
can't tell you why. The control service writes almost no logs. Orchestrator spans go to a no-op
tracer. Nothing ties together the dispatch, executor,
subagent and CI processes that work on one task.

This RFC adds four things, all on the operator's machine:

1. a log file for every process, in one shape;
2. one trace id per task run, passed from process to process;
3. a sign of life from the control service that the watchdog can read;
4. a `cli-logs` command that shows a task run in one place.

Sending data off the machine stays optional and off by default.

## Context

- Knowledge store: `cli-context query` returned no entries for "observability",
  "observability logging tracing", "desktop app error reporting" or "local-first telemetry
  opt-in offsite" (2026-12-20). None to cite.
- Trigger: DEC-0557. AISDLC-1651 (stuck `⇔` cursor, dead terminal) failed because nobody
  could reproduce it, and at that time the desktop app recorded nothing that would show the failure.
  AISDLC-1673 has since added the app's own log.
- Prior art in this repo:
  - RFC-0023 §12: self-telemetry stays local, and sending it off the machine would be opt-in.
  - RFC-0025: local first, "not a SaaS observability surface".
  - RFC-0050: rejected the harness's OpenTelemetry export as the usage source.
  - RFC-0063: flow KPIs, kept in per-checkout files.
  - RFC-0064: gap watchdog, desktop notification plus an optional webhook.
  - RFC-0066: the control service and the desktop app.
- RFC-0060 OQ-8 (observability surface for a multi-machine scheduler) stays open. This RFC
  covers one machine only and does not resolve OQ-8. Its log shape and trace id are what a
  later RFC-0060 surface would read.
- RFC-0033 (governance report) is a periodic summary, not runtime observability. It is not
  affected.

## Current state (survey of main@0d2392558, 2026-12-20; desktop app, control service and notices re-checked 2026-12-23)

| Area | Today | Source |
|---|---|---|
| Orchestrator logs | JSON lines to stdout/stderr in the dogfood CLIs, plain `[ai-sdlc]` text elsewhere; no file, no retention | `orchestrator/src/logger.ts`, `structured-logger.ts`, `reference/src/telemetry/logging.ts` |
| Spans | `withSpan` in execute, fix-ci and fix-review; none in pipeline-cli. Only `@opentelemetry/api` is installed, with no SDK, so spans are no-ops | `reference/src/telemetry/instrumentation.ts`, `reference/package.json` |
| OTel bridge | `createOTelBridge` is re-exported but has no non-test caller; the barrel re-export hides it from the dark-code gate | `orchestrator/src/otel-exporter.ts`, `index.ts:806` |
| Command timings | `~/.ai-sdlc/timings.jsonl`, rotated at 5 MiB, carries `taskId` | `pipeline-cli/src/telemetry/timings.ts` |
| Usage | `~/.ai-sdlc/usage/ledger-YYYY-MM.jsonl` | `reference/src/usage/` |
| Hierarchy | tick log, watchdog, webhook health, KPIs and alarms, gh-calls; all gitignored board files, per checkout | `pipeline-cli/src/hierarchy/`, `docs/operations/kpi.md` |
| Control service | WebSocket on 127.0.0.1, token-gated. Writes `control-service.json` (pid, port, versions, start time) at start and removes it on close; the watchdog reports it when the file is missing or the pid is dead. Nothing shows a frozen process; about two log calls | `control-service/src/server.ts`, `pipeline-cli/src/hierarchy/control-registry.ts`, `handoff-readers.ts` |
| Desktop app | done in AISDLC-1673: a plain-text log in the platform log folder (1 MB per file, 4 rotated files), a panic hook, an error boundary and `unhandledrejection` capture | `desktop-app/src-tauri/src/logging.rs`, `desktop-app/src/logging.ts`, `ErrorBoundary.tsx` |
| Correlation | `AI_SDLC_ACTIVE_TASK_ID` and `AI_SDLC_HIERARCHY_SESSION` exist; `runId` is local to `execute.ts:1377`; there is no shared trace id | survey |
| Notices | Slack and email "pending" files that the product never sends (outside cron jobs are the documented reader); the decision notifier has no production caller | `pipeline-cli/src/capture/capture-lifecycle.ts`, `decisions/notification.ts` |

## Goals

1. Every long-running or task-scoped process writes a log file in one shape (below).
2. A crash or unhandled error in the desktop app or the control service leaves a record on
   disk.
3. One trace id follows a task run across dispatch, executor, pipeline-cli, orchestrator,
   subagent hooks and the CI checks it starts.
4. `cli-logs --task <id>` (or `--trace <id>`) prints one timeline of that run, merging log
   files, `timings.jsonl`, orchestrator events and board events.
5. The watchdog can tell that the control service has died or frozen, without connecting to it.
6. Code that delivers nothing on its own is wired, deleted, or documented as an integration point
   for a host application (OQ-2, OQ-4).

## Non-Goals

- A hosted backend, SaaS error tracker or paging service. Choosing one costs money and needs
  credentials; the operator answered that crash reports stay local (OQ-5).
- A multi-machine or multi-user view (RFC-0060 OQ-8).
- Changing where RFC-0063 KPIs and RFC-0064 watchdog data are stored (see OQ-6).
- Model-usage accounting (RFC-0050 owns it).
- A dashboard. `dashboard/` is being deleted (AISDLC-1570). A desktop Logs view is possible
  later work (OQ-7).

## Proposal

### Five-step review (requirements first)

1. **Question the requirement.** The need is to find out why a run failed or stalled
   without reproducing it, and to see what is running now. Both can be done on the
   machine, so nothing has to leave it.
2. **Delete.** Remove the notification files the product never sends, after one deprecation
   release (OQ-4). Add no OpenTelemetry SDK (OQ-2) and no health route (OQ-3).
3. **Simplify.** Keep one log shape and one directory. Use the JSONL convention that
   `timings.jsonl` and the usage ledger already follow, not a new store.
4. **Accelerate.** The shared log comes first, because everything else reads it.
5. **Automate last.** The watchdog quotes the log only after the timeline command works.

### Log record (one shape for every component)

```json
{"v":1,"ts":"2026-12-20T18:00:00.000Z","level":"info","component":"control-service",
 "msg":"session attached","traceId":"4bf92f3577b34da6a3ce929d0e0e4736","taskId":"AISDLC-1651",
 "project":"<repository id>",
 "session":"ai-sdlc-executor-aisdlc-1651","pid":1234,"attrs":{},"err":{"name":"","message":"","stack":""}}
```

- **File:** `~/.ai-sdlc/logs/<component>-YYYY-MM-DD.jsonl`. Kept at most 14
  days, and less when the folder passes 500 MB, oldest first. A writer stops at 100 MB per file and
  records that it stopped (OQ-1).
- **Fields:** `traceId`, `taskId` and `session` are taken from the environment when set.
  `project` is the repository identifier from `repoIdFor` (`usage/repo-id.ts`), omitted when no
  repository is known (OQ-6).
  `attrs` goes through the same allowlist sanitizer as `timings.ts`, so no secrets, tokens
  or prompt text are logged.
- **Level:** set with `AI_SDLC_LOG_LEVEL`, default `info`.
- **Desktop app:** keeps its own plain-text log (AISDLC-1673). `cli-logs` reads it with a small
  second reader. It carries no trace or task id.
- **Control service:** logs connections, auth refusals (without the token), requests at
  `debug`, errors and shutdown.
- **Orchestrator and pipeline-cli:** the structured logger gets a file sink. The plain-text
  console logger stays for interactive use.

### Trace id

- `cli-hierarchy` mints a W3C trace id when an executor claims a task. It is exported as
  `TRACEPARENT` (the W3C environment-variable convention) plus `AI_SDLC_TRACE_ID`, next to
  `AI_SDLC_ACTIVE_TASK_ID`.
- Everything the executor starts inherits it: pipeline-cli steps, orchestrator runs and hook
  scripts.
- `timings.jsonl`, orchestrator events, `gh-calls.jsonl` and board events gain a `traceId`
  field. The field is additive and readers ignore unknown fields.
- The PR body footer records the trace id, so a CI failure can be joined back to its run. CI
  does not join the live trace.
- `execute.ts`'s local `runId` becomes the trace id.

### Control-service sign of life

The service rewrites an optional `lastSeenAt` in `control-service.json` every 30 s, and `close()`
stops the timer. The watchdog also reports the service when `lastSeenAt` is more than 120 s old. A
file without the field is judged on the pid alone. No route is added (OQ-3). This does not catch a
service whose event loop runs while its requests fail.

### `cli-logs`

- **Command:** `node pipeline-cli/bin/cli-logs.mjs --task AISDLC-N | --trace <id> | --component <c>
  [--since 2h] [--level warn] [--json]`.
- **Sources:** it merges, by timestamp, the log files, `timings.jsonl`, orchestrator events,
  the board's `board-events.jsonl`, `tick-log.jsonl` and `gh-calls.jsonl` for the current
  checkout.
- **Project:** shows the current project unless all projects are asked for, and prints how many
  records it left out because they name no project.
- **Output:** one timeline.
- **Use:** the watchdog and the planner's orient can quote its last errors for a failed task.

### Export (not bundled)

No OpenTelemetry SDK is installed, so nothing leaves the machine, which matches RFC-0023 §12 and
RFC-0025. The span calls and `createOTelBridge` stay as integration points for an application that
starts its own SDK, and are documented as such (OQ-2).

## Implementation plan (phases; each phase lands on its own)

| Phase | Work | Depends on |
|---|---|---|
| 1. Sign of life | control service: `lastSeenAt` in the state file and the watchdog check; tests for sleep and a loaded machine | none |
| 2. Shared log | one log module in the reference package with a file sink, used by orchestrator, pipeline-cli and control service; move `usage/repo-id.ts` to reference; `AI_SDLC_LOG_LEVEL`; the age and size limits; the log folder in the disk report with its own limit | none |
| 3. Trace id | mint at claim, propagate through env, add `traceId` to timings, events, gh-calls and board events, PR footer; replace local `runId` | Phase 2 |
| 4. `cli-logs` | the timeline command, with a reader for the desktop log; watchdog and orient quote the last errors of a failed task; file the follow-up for a desktop Logs screen (OQ-7) | Phase 3 |
| 5a. OpenTelemetry | document the integration points; fix the bridge exporting gauges as running totals | none |
| 5b. Notices | drop the 3-day history entry and print the deprecation line; amend RFC-0024 OQ-6 and OQ-9; wire or delete `sendDecisionNotifications`; in a later release delete both writers, their history entries, the rate-ceiling notice and their config keys | none |

AISDLC-1673 already delivered the desktop crash record that the first draft had as phase 1.

## Open Questions

### OQ-1: Log directory and retention

Where do log files live, and what removes old ones?

**Resolution (2026-12-23, full rubric, planner under DEC-0468; DEC-0574, ledger `.ai-sdlc/decisions/evidence/DEC-0574.json`):** **`~/.ai-sdlc/logs/<component>-YYYY-MM-DD.jsonl`, at most 14 days and 500 MB, 100 MB per file.** A run must be explainable after its process and worktree are gone. Two limits are more code than one, but age alone does not stop a runaway writer and size alone promises no history. The limits rest on a one-day sample and are falsified if a normal two weeks passes 500 MB. The desktop log stays where it is.

### OQ-2: OpenTelemetry SDK or JSONL only

Add an SDK and exporter, or make the log files the only record?

**Resolution (2026-12-23, full rubric, planner under DEC-0468; DEC-0575, ledger `.ai-sdlc/decisions/evidence/DEC-0575.json`):** **No SDK; JSONL is the record.** The span calls and `createOTelBridge` do nothing here on their own, but they are integration points for a host application, and the bridge serves the OTLP recommendation in `spec/metrics.md`. Both are documented, and the bridge's gauge export is fixed. Falsified by the first adopter who needs a bundled exporter.

### OQ-3: Control-service liveness without a token

How does the watchdog tell that the service is working?

**Resolution (2026-12-23, full rubric, planner under DEC-0468; DEC-0576, ledger `.ai-sdlc/decisions/evidence/DEC-0576.json`):** **An optional `lastSeenAt` in the existing state file, every 30 s, reported after 120 s.** No frozen service is on record, so the pid check may be enough, but the change is small. Probing the existing 401 answer would need no service change, but ends the no-connection rule of AISDLC-1561. Falsified by a false alert on a loaded machine or after sleep.

### OQ-4: Slack and email pending files

Wire a sender, or delete the writers?

**Resolution (2026-12-23, full rubric, planner under DEC-0468; DEC-0577, ledger `.ai-sdlc/decisions/evidence/DEC-0577.json`):** **Deprecate for one release, then delete.** The history says a person was notified when the product sent nothing. The files are a documented hand-over point for outside senders, so the deprecation release lets a real user object first; if one does, the files stay with an honest label instead.

### OQ-5: External error tracking or paging

Should crashes or KPI breaches reach a hosted service?

**Resolution (2026-12-22, operator):** **No. Crash reports stay on the machine.** Class (c), answered by the operator.

### OQ-6: Per machine or per checkout

Is the log store per machine, and do the KPIs move?

**Resolution (2026-12-23, full rubric, planner under DEC-0468; DEC-0578, ledger `.ai-sdlc/decisions/evidence/DEC-0578.json`):** **Logs per machine with a `project` field; the KPI and watchdog files stay where they are.** One run's records come from several folders. A record with no project is shown only when all projects are asked for. Two full clones of one remote share an identifier, which is accepted; falsified by someone needing to tell them apart.

### OQ-7: Desktop Logs view

Does the app get a Logs screen in this RFC?

**Resolution (2026-12-23, full rubric, planner under DEC-0468; DEC-0579, ledger `.ai-sdlc/decisions/evidence/DEC-0579.json`):** **Deferred.** A screen needs records to show and a design the operator approves. Phase 4 files the follow-up with a mockup. An instruction from the operator to build it replaces this answer.

## Velocity impact (DEC-0048)

- Phases 3 and 4 shorten each failed-task diagnosis from reading several board files by
  hand to running one command.
- Phase 1 turns a frozen control service from something the operator notices into an alert.

## References

RFC-0023 §12, RFC-0025, RFC-0050, RFC-0051, RFC-0060 (OQ-8), RFC-0063, RFC-0064, RFC-0066,
DEC-0557, DEC-0558, DEC-0574 to DEC-0579, AISDLC-1561, AISDLC-1570, AISDLC-1673, `docs/operations/kpi.md`.

## Sign-Off

- [x] Engineering (Dominique Legault, 2026-12-23)
- [x] Operator (Dominique Legault, 2026-12-23)

Signed on the operator's instruction of 2026-12-23, after all Open Questions were answered.

## Revision History

| Version | Date | Change |
|---|---|---|
| 0.1 | 2026-12-20 | Draft from the operator direction relayed by dispatch. |
| 0.2 | 2026-12-23 | All Open Questions answered (DEC-0574 to DEC-0579; OQ-5 by the operator). Desktop crash record removed from the plan (AISDLC-1673 delivered it); the `health` request replaced by `lastSeenAt`; no SDK bundled. |
| 0.2 | 2026-12-23 | Signed Off (Engineering + Operator) on the operator's instruction. No change to the design. |
