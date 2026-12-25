---
id: AISDLC-1726
title: 'fix(pipeline-cli): name decision event files whose file name and body disagree'
status: In Progress
assignee: []
created_date: '2026-12-24'
labels:
  - pipeline-cli
  - decisions
priority: medium
dependencies: []
references:
  - pipeline-cli/src/decisions/event-log.ts
  - pipeline-cli/src/cli/decisions.ts
  - pipeline-cli/src/cli/file.ts
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: a record that is skipped without being named is a lost escalation, so it must be visible. 2. Deleted: the wrong path in the error text. 3. Simplified: the reader already detects the mismatch; it only has to say which file. 4. Accelerated: nothing. 5. Automated: none; repair stays manual.

**Problem.** The writer can no longer produce an event whose file name and body carry different decision ids, but old files with that fault remain. The reader only adds them to a count, so `cli-decisions list` says that some lines were skipped and not which. `cli-decisions answer --file` still says that the event is missing from `events.jsonl`, though the store is the `events/` folder.

**Change.** Return the skipped file names, each with a short reason, from `readDecisionEvents`. Print them in `cli-decisions list` (text and JSON). When `show` or `answer` cannot find an id and a skipped file name carries that id, name the file in the error. Correct the `events.jsonl` text in `cli/file.ts` to name the store that was read. No automatic repair.

## Acceptance Criteria

- [ ] #1 `list` names a file whose name and body ids differ, and the reason.
- [ ] #2 `show` and `answer --file` for an id that exists only in such a file name that file.
- [ ] #3 The not-found error names the `events/` folder when that is the store.
- [ ] #4 A store with no fault prints nothing new.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Records.** GitHub issue #3308.
