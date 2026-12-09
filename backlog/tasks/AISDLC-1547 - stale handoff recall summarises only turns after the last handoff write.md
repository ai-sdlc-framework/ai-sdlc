---
id: AISDLC-1547
title: "Stale handoff recall summarises only the turns after the last handoff write"
status: To Do
priority: medium
labels:
  - fix
  - pipeline-cli
  - hierarchy
dependencies: []
references:
  - pipeline-cli/src/hierarchy/transcript-recall.ts
  - docs/operations/cli-hierarchy.md
---

## Description

When `handoff read` prints `## STALE HANDOFF`, the planner must run `cli-hierarchy transcript recall --role planner --previous`. The digest is capped by `DEFAULT_MAX_CHARS = 12_000` (`pipeline-cli/src/hierarchy/transcript-recall.ts:40`), about 3k tokens, and the arcana-website planner measured +6k tokens at startup from it. The handoff already covers everything up to its last write; only the turns after it are missing.

**Fix.**

**Five-step review (requirements first).** 1. Requirement questioned: the recall exists to cover work the handoff missed, which is the turns after the last `handoff write`. 2. Delete: drop the turns before that write from the digest. 3. Simplify: find the last `handoff write` in the previous transcript and digest from there; lower the default cap. 4. Accelerate: a routine stale recall costs well under 1k tokens. 5. Automate: tests pin the window and cap.

## Acceptance Criteria

- [ ] #1 `transcript recall --previous` digests only turns after the last `handoff write` in that transcript; with none, today's window (test).
- [ ] #2 The default cap is at most 4,000 characters; `--max-chars` (or the existing override) still raises it (test).
- [ ] #3 The digest names the timestamp of the handoff write it starts after.
- [ ] #4 `docs/operations/cli-hierarchy.md` describes the new window and cap.

## Context

No knowledge entries matched. Source: request from arcana-website-planner 2026-12-09 (measured on plugin 0.51.0: planner starts at ~72k tokens, ~54k before its first command, +12.5k from Steps 1-3 orientation, +6k from a forced stale-handoff recall). The framework-owned share is about 15k; this is one of four tasks (AISDLC-1544..1547) that cut it.
