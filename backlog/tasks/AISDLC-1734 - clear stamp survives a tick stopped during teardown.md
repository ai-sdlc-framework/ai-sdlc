---
id: AISDLC-1734
title: 'fix(pipeline-cli): clear stamp survives a tick stopped during executor teardown'
status: To Do
assignee: []
created_date: '2026-12-24'
labels:
  - pipeline-cli
  - hierarchy
priority: low
dependencies: []
references:
  - pipeline-cli/src/hierarchy/dispatch-loop.ts
  - pipeline-cli/src/hierarchy/loop-canary.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the canary reads the clear stamp to prove an executor was cleared, so a teardown that happened must leave one. 2. Deleted: nothing. 3. Simplified: no new file. 4. Accelerated: nothing. 5. Automated: none.

**Problem.** The main cause of GitHub issue #3618 was fixed by AISDLC-1681.1. One part is left: the clear stamp is written only after the teardown of an executor returns, so a tick stopped in between leaves a removed executor with no stamp. Found by reading the code, not reproduced.

**Change.** First reproduce the gap in a test that stops the tick after the teardown and before the stamp. Then make the next tick write the missing stamp for an executor whose verdict is recorded and whose session is gone. Do not write a stamp before a teardown has succeeded. If the test shows that the gap cannot occur, close the task with that evidence and no code change.

## Acceptance Criteria

- [ ] #1 A test stops a tick between teardown and stamp; after the next tick the stamp exists.
- [ ] #2 A failed teardown leaves no stamp.
- [ ] #3 A normal teardown writes one stamp.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Records.** GitHub issue #3618, AISDLC-1681.1 (pull request #3908).
