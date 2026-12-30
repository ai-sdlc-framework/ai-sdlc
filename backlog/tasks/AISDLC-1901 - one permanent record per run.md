---
id: AISDLC-1901
title: 'feat(pipeline-cli): code writes one permanent record per agent run'
status: In Progress
assignee: []
created_date: '2026-12-29'
labels:
  - pipeline-cli
  - hierarchy
  - observability
  - rfc-0072
priority: high
dependencies: []
assumes: [RFC-0072]
references:
  - spec/rfcs/RFC-0072-agent-run-history.md
  - pipeline-cli/src/dispatch/board.ts
  - pipeline-cli/src/telemetry/claim-trace.ts
  - pipeline-cli/src/hierarchy/context-size.ts
  - ai-sdlc-plugin/hooks/lib/trace-env.js
  - ai-sdlc-plugin/hooks/session-start.js
  - ai-sdlc-plugin/hooks/subagent-start.js
  - reference/src/usage/paths.ts
  - pipeline-cli/package.json
  - vitest.git-env.setup.mjs
---

## Description

**Problem.** Nothing says which conversation belongs to which attempt at which task. `claimNext` mints a `traceId` per claim and the subagent hook knows the parent session, but no file joins them, and no finished verdict names a session. Every day without a record is a day of runs that can only be joined by inference.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the conversations are already on disk; only the join is missing. 2. Deleted: a database, a new attempt counter and any model step that records something. 3. Simplified: append-only JSON lines keyed by the claim's `traceId`. 4. Accelerated: this ships before the reader and the view. 5. Automated last: a check reports gaps; nothing repairs them.

- **Writer.** New `pipeline-cli/src/runs/record.ts` appends the `opened`, `session`, `agent` and `closed` events of the RFC to `~/.ai-sdlc/runs/runs-YYYY-MM.jsonl`. One environment variable names another folder, as `AI_SDLC_USAGE_DIR` does for the ledger. Folder mode 0700, file mode 0600. A failed write is logged through the RFC-0071 log and never fails the caller. Lines hold ids, times, paths and outcomes only.
- **Claim.** `claimNext` writes `opened` once the claim is recorded, with `project`, `previousRunId`, worker and branch, and `session` when `CLAUDE_CODE_SESSION_ID` is set. A claim that is handed back in the same call (group race, failed write) opens no run.
- **Hooks.** `session-start.js` writes `session` and `subagent-start.js` writes `agent` when the session holds an inflight claim, through a new `ai-sdlc-plugin/hooks/lib/run-record.js`. A test holds it to the TypeScript writer, as `claim-trace.test.ts` does for `trace-env.js`. A session without a claim writes nothing.
- **End.** Each path in `board.ts` that ends a claim writes `closed` with its outcome or reason: `writeVerdict` (except `iterate-needed`, which keeps the claim), `writeDiagnostic`, `releaseInflight`, `requeueInflight`, `parkInflight` and `dropFinishedClaim`. A release after an `iterate-needed` verdict keeps that outcome.
- **Fold.** One function turns the events of a `runId` into a run, also when they lie in two month files. The first `closed` counts.
- **Check.** New `cli-runs check [--since 7d]` compares finished verdicts with the record and prints the runs with no session, and the share of finished runs whose transcript exists.
- **Tests.** The shared test setup points the folder at a temporary one, so no test writes to the operator's record.

**Not in this task.** Planner and dispatch sessions (OQ-4), an import of earlier runs (OQ-5) and any reading of transcript content.

## Acceptance Criteria

- [ ] #1 A claim followed by a verdict gives one run with `opened`, `session` and `closed`; a second claim of the task gives a new run that names the first (test).
- [ ] #2 Each of the six ending paths writes one `closed` event with its reason (test per path), and an `iterate-needed` verdict writes none until the release.
- [ ] #3 A claim handed back after a group race leaves no run (test).
- [ ] #4 With an inflight claim the two hooks append `session` and `agent` events for that run; without one they write nothing (hook tests).
- [ ] #5 The session id is checked against a real `/clear` and a real resume, and the PR body states what was seen: whether the id changes, and that the record names the transcript in use.
- [ ] #6 With an unwritable folder the claim, the verdict and both hooks still succeed (test).
- [ ] #7 The folder and file have modes 0700 and 0600, and no event has a prompt, reply or tool text field (test).
- [ ] #8 `cli-runs check` counts a verdict with no run and a run with no session (test).
- [ ] #9 `pnpm build && node pipeline-cli/bin/cli-verify.mjs`, `pnpm lint` and `pnpm format:check` pass.

## Context

- **Authority.** RFC-0072, all five open questions answered by the planner on 2026-12-28 (DEC-0738 to DEC-0742); signed off by the operator on 2026-12-29 (#4437).
- **Target.** Phase 1 of the RFC counts as done when, over one week of drains, at least 95 percent of finished runs have a session whose transcript exists. That is read from `cli-runs check` after this lands; it is not a condition of the PR.
- **Conflicting statements to settle by AC #5.** `transcript-recall.ts` and `docs/operations/cli-hierarchy.md` say that `/clear` keeps the session id. The Claude Code documentation cited in the DEC-0738 ledger says that `CLAUDE_CODE_SESSION_ID` is updated on `/clear`.
- **State on main (2026-12-29).** No run record, `cli-runs` or `~/.ai-sdlc/runs` exists in the code. The claim, the trace id and the subagent hook exist.
- **Knowledge store.** `cli-context query "run history record transcript reader"` returned no entry on 2026-12-29.
