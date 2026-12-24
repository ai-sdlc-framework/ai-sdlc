---
id: AISDLC-1723
title: 'docs: VISION.md no longer announces RFC-0026 as planned'
status: Done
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

- [x] #1 `VISION.md` no longer describes RFC-0026 as reserved or still to be drafted.
- [x] #2 Both places name DEC-0642, and the RFC list links to `spec/rfcs/RFC-0026-exploration-workstream-pattern.md`.
- [x] #3 No other text in `VISION.md` changes.
- [x] #4 `pnpm format:check` passes.

## Context

- **Records.** DEC-0642 (RFC-0026 retired), AISDLC-1721 (monitoring of research tasks). `cli-context query` found no knowledge entry on this subject.

## Final Summary

## Summary

VISION.md now says RFC-0026 was retired by DEC-0642, in both the emergent-work list and the RFC list, which links to the RFC file. It is committed, pushed and open as draft PR #3992.

## Changes

- VISION.md

## Design decisions

PR #3980 is now redundant; I used its VISION.md diff as is and did not close it. The task file /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1723/backlog/tasks/AISDLC-1723 - VISION.md no longer announces RFC-0026.md had an uncommitted status change (To Do to In Progress) when I started. I left it uncommitted for the orchestrator's completion step. The commit uses the Co-Authored-By trailer given in the task and CLAUDE.md.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — skipped
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 1 review approved (harness: correctness-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
