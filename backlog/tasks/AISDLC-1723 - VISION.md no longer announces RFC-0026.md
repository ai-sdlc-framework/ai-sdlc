---
id: AISDLC-1723
title: 'docs: VISION.md no longer announces RFC-0026 as planned'
status: To Do
assignee: []
created_date: '2026-12-24'
labels:
  - docs
priority: low
dependencies: []
assumes: [RFC-0026]
references:
  - VISION.md
  - spec/rfcs/RFC-0026-exploration-workstream-pattern.md
---

## Description

**Five-step review (requirements first).** 1. Requirement questioned: `VISION.md` should not promise work that DEC-0642 retired. 2. Deleted: two announcements of RFC-0026 as a planned RFC. 3. Simplified: two lines change, nothing else. 4. Accelerated: nothing. 5. Automated: none.

**Problem.** DEC-0642 retired RFC-0026 (exploration workstreams) without a successor. The RFC and the index already say so, but `VISION.md` still says "see RFC-0026 once drafted" in the list of emergent work, and lists RFC-0026 as "reserved" in the list of RFCs. PR #3980 holds this edit but cannot pass the merge gate: it has no review verdict and no linked issue or task.

**Change.** In `VISION.md` only:

- The "Exploration workstreams" item says that research runs as ordinary backlog tasks labelled `research`, and that a separate workstream type (RFC-0026) was retired by DEC-0642.
- The RFC-0026 item in the RFC list links to the RFC file and says it was retired by DEC-0642 without a successor.

The diff of PR #3980 is the intended text and may be used as is. Do not close PR #3980; report that it is redundant.

## Acceptance Criteria

- [ ] #1 `VISION.md` no longer describes RFC-0026 as reserved or still to be drafted.
- [ ] #2 Both places name DEC-0642, and the RFC list links to `spec/rfcs/RFC-0026-exploration-workstream-pattern.md`.
- [ ] #3 No other text in `VISION.md` changes.
- [ ] #4 `pnpm format:check` passes.

## Context

- **Records.** DEC-0642 (RFC-0026 retired), AISDLC-1721 (monitoring of research tasks). `cli-context query` found no knowledge entry on this subject.
