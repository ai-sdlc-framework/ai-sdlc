---
id: AISDLC-1749
title: 'fix(test): claim-wait and control-service idle tests hold under machine load'
status: To Do
assignee: []
created_date: '2026-12-25'
labels:
  - tests
  - pipeline-cli
  - control-service
priority: medium
dependencies: []
references:
  - pipeline-cli/src/dispatch/claim-wait.ts
  - pipeline-cli/src/dispatch/claim-wait.test.ts
  - control-service/src/idle.test.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: both tests prove real behaviour (a claim wakes when a manifest arrives; the service notices an idle pane); they stay. 2. Deleted: any wait on real file-system notifications or wall-clock time that the test does not need. 3. Simplified: the tests drive the watcher and the clock themselves. 4. Accelerated: no repeat runs. 5. Automated: nothing new.

**Problem.** `pipeline-cli/src/dispatch/claim-wait.test.ts` and `control-service/src/idle.test.ts` time out when the machine is loaded, and `claim-wait` has also failed alone: the escalations of AISDLC-1175, AISDLC-1187 and AISDLC-1190 in November reported it, one with "fs.watch delivers no events on this host". On 2026-12-25 they stopped AISDLC-1733, whose change touches neither package (DEC-0648). AISDLC-1624 repaired other load-sensitive watcher tests of the control service the same way.

**Change.** Find why each test waits (read the November escalation files under `.ai-sdlc/dispatch/escalations/` and the test code first). Make each test independent of notification delivery time and of wall-clock timers: inject the watcher or the clock, or drive the fallback poll directly. Do not raise a timeout as the fix, and do not skip or weaken an assertion. If `claim-wait.ts` itself can miss an event that its poll does not cover, fix that and say so in the PR.

## Acceptance Criteria

- [ ] #1 Each of the two test files passes 20 runs in a row while the other test suites run beside it; the PR body gives the command and the result.
- [ ] #2 No test in the two files depends on a real `fs.watch` event arriving within a time limit.
- [ ] #3 No timeout was raised and no assertion removed; the PR body lists what each changed test waited on before.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` and `pnpm dark-code:check` pass.

## Context

- **Decision.** DEC-0648, answered `fix-main-then-reenter` on 2026-12-25 with this task filed beside the re-entry; AISDLC-1733 does not wait for it.
- **Knowledge store.** `cli-context query "decision automation late-pr alarm planner notice evidence draft"` returned no entries on 2026-12-25.
