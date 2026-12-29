---
id: AISDLC-1905
title: 'feat(control-service): read calls for runs and their transcripts'
status: To Do
assignee: []
created_date: '2026-12-29'
labels:
  - control-service
  - security
  - rfc-0072
priority: medium
dependencies:
  - AISDLC-1903
assumes: [RFC-0072, RFC-0066]
blocked:
  reason: >-
    Waits on the operator to approve the mockup of the Runs view in AISDLC-1695.1
    (RFC-0072 phase 3, DEC-0579).
references:
  - spec/rfcs/RFC-0072-agent-run-history.md
  - control-contract/src/calls.ts
  - control-contract/src/version.ts
  - control-service/src/handlers.ts
  - control-service/src/no-writes.test.ts
  - control-service/src/bounds.test.ts
  - pipeline-cli/src/telemetry/timeline.ts
  - pipeline-cli/package.json
  - docs/operations/control-service-runbook.md
---

## Description

**Problem.** The desktop app reads everything through the control service, which has no call for a run or for transcript content.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the app reads no files itself, so the view needs calls. 2. Deleted: any write call and any push of transcript text as an event. 3. Simplified: thin handlers over the functions behind `cli-runs`. 4. Accelerated: the same bounded pages. 5. Automated last: nothing.

- Add `runs.list`, `runs.show` and `runs.transcript` to the contract as one additive minor version. The set of write calls does not change.
- `runs.show` returns the run with its sessions, agents and one page of its log records, read through the reader that `cli-logs --trace` uses. The RFC names three calls and none for logs.
- `runs.transcript` takes a run id, an optional agent id and a page position, and one entry when its full tool input and output are asked for. No request field is a path.
- The calls use the existing loopback, Host and token checks and answer only for the project of the request.
- `pipeline-cli` exports the run functions under a new package path, as it does for the backlog and worktree reads.

## Acceptance Criteria

- [ ] #1 For the same run, each call returns the same data as the matching `cli-runs` command (test).
- [ ] #2 The log page of `runs.show` has the same records in the same order as `cli-logs --trace` (test).
- [ ] #3 A run of another project, an unknown run id and a path given as a run id are refused (test).
- [ ] #4 The calls are refused without the token and with a foreign Host header (test).
- [ ] #5 `writeCallNames` is unchanged, and the no-writes and response size tests cover the three calls.
- [ ] #6 A secret-shaped value in a transcript and in a log record is redacted in the response (test).
- [ ] #7 A client built for the previous minor version still connects (test).
- [ ] #8 The security reviewer has reviewed the routes, and the PR body links the verdict.
- [ ] #9 `pnpm build && node pipeline-cli/bin/cli-verify.mjs`, `pnpm lint` and `pnpm format:check` pass.

## Context

- **Authority.** RFC-0072, all five open questions answered by the planner on 2026-12-28 (DEC-0738 to DEC-0742); signed off by the operator on 2026-12-29 (#4437).
- **Provisional.** OQ-2 (DEC-0739) is provisional until the security reviewer has checked the reader and the operator has approved the mockup.
- **Related.** AISDLC-1574 publishes the contract package later and needs no change.
- **Knowledge store.** `cli-context query "run history record transcript reader"` returned no entry on 2026-12-29.
