---
id: AISDLC-1728
title: 'fix(plugin): a receipt that arrives before the send is recorded counts'
status: In Progress
assignee: []
created_date: '2026-12-24'
labels:
  - ai-sdlc-plugin
  - hierarchy
priority: medium
dependencies: []
references:
  - ai-sdlc-plugin/hooks/hierarchy/dispatch.ts
  - ai-sdlc-plugin/hooks/hierarchy/executor.ts
  - pipeline-cli/src/hierarchy/delivery.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: the check exists to find lost messages, and this message was delivered. 2. Deleted: a false alarm. 3. Simplified: one time taken earlier; no longer grace period. 4. Accelerated: nothing. 5. Automated: none.

**Problem.** `recordSend` takes its time after the send returns. The receiver can write its receipt before that, and `receiptStateOf` accepts only a receipt that is not older than the send. GitHub issue #3643 saw a receipt 82 ms older than its send record, shown as a missing receipt.

**Change.** Take the time before the send starts and pass it to `recordSend` at every call site. The rest of the record keeps its shape.

## Acceptance Criteria

- [ ] #1 A message delivered before the send returns is shown as received.
- [ ] #2 A receipt from an earlier send of the same text does not satisfy a new send.
- [ ] #3 A refused send, a wrong sender and a truly missing receipt are still told apart.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Records.** GitHub issue #3643, AISDLC-1464.
