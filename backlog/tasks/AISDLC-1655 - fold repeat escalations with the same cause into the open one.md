---
id: AISDLC-1655
title: 'fix(hierarchy): fold repeat escalations with the same cause into the open one'
status: In Progress
assignee: []
created_date: '2026-12-17'
labels:
  - hierarchy
  - escalations
priority: medium
dependencies: []
references:
  - ai-sdlc-plugin/hooks/hierarchy/dispatch.ts
  - pipeline-cli/src/hierarchy/escalation-file.ts
  - pipeline-cli/src/hierarchy/escalation-file.test.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: an escalation file exists so the planner sees each blocker once. On 2026-12-17 one deadlock (DEC-0521, AISDLC-1650 and 1651 each waiting on the other) produced 105 files named `AISDLC-1650-*.json` in `<board>/escalations/` between 02:43Z and about 15:00Z: 1 from the dependency preflight and 104 written by the dispatch hooks module's `default:` branch (`ai-sdlc-plugin/hooks/hierarchy/dispatch.ts:1181`) as `unclassified message from ai-sdlc-executor-aisdlc-1650: ...`. The executor pinned to 1650 replied to each re-issued `/ai-sdlc:executor` with a differently worded refusal, and `findExistingEscalation` (AISDLC-1551, `escalation-file.ts`) only matches an identical message, so every reply became a new file and a new planner notification. The requirement stands; the duplicates are the defect. 2. Deleted: nothing. 3. Simplified: an unclassified message folds into the open file for the same sender and task instead of opening a new one. 4. Accelerated: the planner reads one file with a count and the latest text. 5. Automated: the fold.

**Change.**

1. For an unclassified message, the dedupe key is sender plus task id (the id the `default:` branch extracts), not the full text. When an open (unanswered, no `.answered` marker) file for that key exists, update it in place: increment a `count`, keep the first `createdAt`, set `lastSeenAt` and `latestMessage`. No new file and no new planner notification inside `ESCALATION_NOTIFY_WINDOW_MS`.
2. Messages with no task id (`UNKNOWN`) keep today's exact-text match.
3. Classified escalations (preflight refusals, tick failures, scheduled restarts) keep their current keys; this task changes only the unclassified path.
4. A file answered by the planner (`.answered` marker or `answeredAt`) is never reopened; the next message opens a new file.

## Acceptance Criteria

- [ ] #1 Test: five unclassified messages with different text from the same sender about the same task leave one file with `count: 5`, the first `createdAt` and the fifth message as `latestMessage`, and send one planner notification.
- [ ] #2 Test: the same five messages from two different senders leave two files.
- [ ] #3 Test: after the open file is marked answered, the next message opens a new file.
- [ ] #4 Test: an unclassified message with no task id still dedupes only on identical text.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Knowledge store.** `cli-context query "escalation duplicate"` checked on 2026-12-17; no entries cited.
- **Evidence.** `<board>/escalations/AISDLC-1650-*.json`: 105 files, 104 starting `unclassified message from ai-sdlc-executor-aisdlc-1650`. DEC-0521 (the deadlock, answered `refresh-1651`).
- **Records.** AISDLC-1551 (same-message dedupe), AISDLC-1190 (planner notification per new escalation), AISDLC-1488.
- **Operator, 2026-12-17:** approved this title.
