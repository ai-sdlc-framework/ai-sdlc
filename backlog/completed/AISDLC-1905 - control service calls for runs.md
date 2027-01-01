---
id: AISDLC-1905
title: 'feat(control-service): read calls for runs and their transcripts'
status: Done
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

- [x] #1 For the same run, each call returns the same data as the matching `cli-runs` command (test).
- [x] #2 The log page of `runs.show` has the same records in the same order as `cli-logs --trace` (test).
- [x] #3 A run of another project, an unknown run id and a path given as a run id are refused (test).
- [x] #4 The calls are refused without the token and with a foreign Host header (test).
- [x] #5 `writeCallNames` is unchanged, and the no-writes and response size tests cover the three calls.
- [x] #6 A secret-shaped value in a transcript and in a log record is redacted in the response (test).
- [x] #7 A client built for the previous minor version still connects (test).
- [ ] #8 The security reviewer has reviewed the routes, and the PR body links the verdict.
- [x] #9 `pnpm build && node pipeline-cli/bin/cli-verify.mjs`, `pnpm lint` and `pnpm format:check` pass.

## Context

- **Authority.** RFC-0072, all five open questions answered by the planner on 2026-12-28 (DEC-0738 to DEC-0742); signed off by the operator on 2026-12-29 (#4437).
- **Provisional.** OQ-2 (DEC-0739) is provisional until the security reviewer has checked the reader. The operator approved the mockup on 2026-12-30 (DEC-0788).
- **Related.** AISDLC-1574 publishes the contract package later and needs no change.
- **Knowledge store.** `cli-context query "run history record transcript reader"` returned no entry on 2026-12-29.

## Final Summary

## Summary

Contract 1.22.0 adds the read calls `runs.list`, `runs.show` and `runs.transcript` to the control service, backed by the same read functions as `cli-runs`. This round found no code defect to fix and added no commit: all verification passed again and draft PR 4607 holds the work.

## Changes

- control-contract/README.md
- control-contract/src/calls.ts
- control-contract/src/contract.test.ts
- control-contract/src/version.ts
- control-service/src/__test-helpers/requests.ts
- control-service/src/__test-helpers/runs.ts
- control-service/src/bounds.test.ts
- control-service/src/calls.test.ts
- control-service/src/handlers.ts
- control-service/src/no-writes.test.ts
- control-service/src/runs.test.ts
- control-service/src/server.ts
- control-service/src/writes.test.ts
- docs/operations/control-service-runbook.md
- pipeline-cli/package.json
- pipeline-cli/src/cli/runs.ts
- pipeline-cli/src/runs/read.test.ts
- pipeline-cli/src/runs/read.ts

## Design decisions

The only finding this round was the 48 minute run time against the 45 minute budget (DEC-0392). `pnpm build` and `cli-verify` (including lint, format check and patch coverage) passed on 0c5eda90b, as did the full control-service and control-contract test suites. `cli-verify` alone ran for more than 11 minutes. `origin/main` has no new commits, so the branch needs no rebase and the pushed head matches the local one.

AC8 is still open: the security reviewer has not reviewed the new routes and the PR body links no verdict. The PR body says it should not merge until that is done, and OQ-2 (DEC-0739) stays provisional until then.

One change is uncommitted in /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1905: the task file status moved from To Do to In Progress. It was not made by a commit of this round, so I left it.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (20730 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
