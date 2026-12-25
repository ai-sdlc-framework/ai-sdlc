---
id: AISDLC-1728
title: 'fix(plugin): a receipt that arrives before the send is recorded counts'
status: Done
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

- [x] #1 A message delivered before the send returns is shown as received.
- [x] #2 A receipt from an earlier send of the same text does not satisfy a new send.
- [x] #3 A refused send, a wrong sender and a truly missing receipt are still told apart.
- [x] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Records.** GitHub issue #3643, AISDLC-1464.

## Final Summary

## Summary

All four verification commands pass on the rebased head 149a29611, so no new commit was needed. The earlier format:check failure on the decision evidence files no longer occurs.

## Changes

- ai-sdlc-plugin/hooks/hierarchy/dispatch.ts
- ai-sdlc-plugin/hooks/hierarchy/notices.ts
- ai-sdlc-plugin/mods/tests/hierarchy-dispatch.test.ts
- ai-sdlc-plugin/mods/tests/hierarchy-notices.test.ts

## Design decisions

As instructed, I did not rebase, push or open a pull request. The rebased head still needs the orchestrator to push it. The pipeline's uncommitted status change to the AISDLC-1728 task file is left as it was. I checked acceptance criteria 1-3 only through the passing test suite in this round; I did not re-review the diff.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
