---
id: AISDLC-1906
title: 'feat(desktop-app): a running attempt shows its last activity and what it waits for'
status: Done
assignee: []
created_date: '2026-12-29'
labels:
  - desktop-app
  - control-service
  - pipeline-cli
  - rfc-0072
priority: medium
dependencies:
  - AISDLC-1695.1
assumes: [RFC-0072, RFC-0066]
references:
  - spec/rfcs/RFC-0072-agent-run-history.md
  - pipeline-cli/src/runtime/verify-slots.ts
  - pipeline-cli/src/hierarchy/permission-blocked.ts
  - pipeline-cli/src/hierarchy/context-size.ts
  - control-contract/src/calls.ts
  - control-contract/src/version.ts
---

## Description

**Problem.** To learn whether a running agent works or is stuck, a person has to attach to its terminal. The facts are already on the machine: the end of its transcript, the test slot queue, open decisions and the permission prompt marker.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the question is "what did it do last, and when". 2. Deleted: a model that explains a stall. 3. Simplified: known facts only, from files that exist. 4. Accelerated: read the end of the newest transcript, never the whole file. 5. Automated last: no alert; the watchdog keeps that job.

- For a run with an inflight claim, find the newest transcript among its sessions and subagents, and return its last entry, redacted, with its time.
- Name the waiting reason when a fact supports one: a ticket in the test slot queue for this task, a decision this task waits on, a permission prompt of its executor, or no activity for some minutes. With no fact, show only the last activity.
- Add the state to `runs.show` and `cli-runs show` as optional fields (additive minor version). The view asks again while a running attempt is open, and stops when it is closed or left.

## Acceptance Criteria

- [x] #1 With two subagent transcripts the last entry comes from the one written last (test).
- [x] #2 Each of the four waiting reasons is shown from a fixture of its source, and none is shown without one (test).
- [x] #3 A transcript larger than the tail limit is not read whole (test).
- [x] #4 A finished run has no live state, and the view stops asking for it (test).
- [x] #5 The last entry is redacted (test).
- [x] #6 `pnpm build && node pipeline-cli/bin/cli-verify.mjs`, `pnpm lint` and `pnpm format:check` pass.

## Context

- **Authority.** RFC-0072, all five open questions answered by the planner on 2026-12-28 (DEC-0738 to DEC-0742); signed off by the operator on 2026-12-29 (#4437).
- **Source.** RFC-0072, section "Live state" and implementation phase 4. The screen part is in the mockup of AISDLC-1695.1.
- **Knowledge store.** `cli-context query "run history record transcript reader"` returned no entry on 2026-12-29.

## Final Summary

## Summary

Fixed the round 1 finding: the layout e2e test now looks for the last entry inside the Conversation list, because the new Live state panel shows the same text. Committed only; this is a resumed round, so the orchestrator pushes.

## Changes

- desktop-app/e2e/layout.e2e.test.ts

## Design decisions

desktop-app test:e2e passes (6 files, 33 tests). I checked two screenshots of the open run (conversation at 1200x800, call at 1920x1080): the Live state line sits between the run heading and the agent path, with no overlap or clipping. cli-verify, pnpm lint and pnpm format:check all exited 0. Not committed: the task file's status change to In Progress and the untracked .ai-sdlc/reviews/aisdlc-1906.jsonl, neither of which I edited. That review file also holds minor findings on openDecisions in pipeline-cli/src/runs/live.ts (a closed decision may still show, and only the first open decision is kept). They were not in this round's feedback, so I did not change them.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (21382 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
