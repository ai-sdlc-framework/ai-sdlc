---
id: AISDLC-1906
title: 'feat(desktop-app): a running attempt shows its last activity and what it waits for'
status: In Progress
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

- [ ] #1 With two subagent transcripts the last entry comes from the one written last (test).
- [ ] #2 Each of the four waiting reasons is shown from a fixture of its source, and none is shown without one (test).
- [ ] #3 A transcript larger than the tail limit is not read whole (test).
- [ ] #4 A finished run has no live state, and the view stops asking for it (test).
- [ ] #5 The last entry is redacted (test).
- [ ] #6 `pnpm build && node pipeline-cli/bin/cli-verify.mjs`, `pnpm lint` and `pnpm format:check` pass.

## Context

- **Authority.** RFC-0072, all five open questions answered by the planner on 2026-12-28 (DEC-0738 to DEC-0742); signed off by the operator on 2026-12-29 (#4437).
- **Source.** RFC-0072, section "Live state" and implementation phase 4. The screen part is in the mockup of AISDLC-1695.1.
- **Knowledge store.** `cli-context query "run history record transcript reader"` returned no entry on 2026-12-29.
