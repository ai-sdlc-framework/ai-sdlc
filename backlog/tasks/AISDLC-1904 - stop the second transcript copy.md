---
id: AISDLC-1904
title: 'chore: transcript recall reads the originals and the second transcript copy stops'
status: To Do
assignee: []
created_date: '2026-12-29'
labels:
  - pipeline-cli
  - hierarchy
  - removal
  - rfc-0072
priority: medium
dependencies:
  - AISDLC-1903
assumes: [RFC-0072]
references:
  - spec/rfcs/RFC-0072-agent-run-history.md
  - .claude/hooks/archive-transcript.sh
  - .claude/hooks/archive-transcript.test.js
  - .claude/settings.json
  - pipeline-cli/src/hierarchy/transcript-recall.ts
  - pipeline-cli/src/cli/hierarchy.ts
  - ai-sdlc-plugin/commands/executor.md
  - docs/operations/transcript-archive.md
  - docs/operations/cli-hierarchy.md
---

## Description

**Problem.** The `SessionEnd` hook copies every transcript of this checkout into `.claude/transcripts`, which held 5.5 GB on 2026-12-28 and is never pruned. The copy dates from a 30-day limit on the originals. The operator has since set 180 days (AISDLC-1815). `transcript recall --file` accepts only the copy folder, so the hook cannot simply be removed.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a cleared session must be able to read its past; the original serves that. 2. Deleted: the hook, its test and its settings entry. 3. Simplified: one retention setting for transcripts. 4. Accelerated: a session end copies nothing. 5. Automated last: nothing new.

- First, `transcript recall --file` also accepts a transcript inside the Claude Code transcript folder, checked with the containment function of AISDLC-1903. It still accepts the copy folder, so existing copies stay readable.
- The handoff's Transcript section names the original, and an earlier copy only when the original is gone.
- Then remove `archive-transcript.sh`, its test and its `SessionEnd` entry. Keep the ignore rule for `.claude/transcripts/`.
- `executor.md`, `transcript-archive.md` and `cli-hierarchy.md` point at the originals. They say that the copies already made are left in place.

**Not in this task.** Deleting the copies already made. That is the operator's decision (OQ-3); some sessions exist only there.

## Acceptance Criteria

- [ ] #1 `transcript recall --file` reads an original and an existing copy, and refuses any other path, also through a link (test).
- [ ] #2 A handoff written after a restart names the original transcript of the previous session and digests it (test).
- [ ] #3 With no original, the handoff names the existing copy (test).
- [ ] #4 `.claude/settings.json` has no `SessionEnd` entry for the copy, and no tracked code or current document outside history names `archive-transcript.sh`.
- [ ] #5 The diff deletes nothing under `.claude/transcripts/`, and the PR body says so.
- [ ] #6 `pnpm build && node pipeline-cli/bin/cli-verify.mjs`, `pnpm lint` and `pnpm format:check` pass.

## Context

- **Authority.** RFC-0072, all five open questions answered by the planner on 2026-12-28 (DEC-0738 to DEC-0742); signed off by the operator on 2026-12-29 (#4437).
- **Source.** OQ-3 (DEC-0740): the copy stops once the recall command can read the originals. The hook came with AISDLC-1133.
- **Knowledge store.** `cli-context query "run history record transcript reader"` returned no entry on 2026-12-29.
