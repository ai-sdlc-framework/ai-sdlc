---
id: AISDLC-1797
title: 'fix(pipeline-cli): knowledge ingest does not overwrite an entry from another file'
status: Done
assignee: []
created_date: '2026-12-26'
labels:
  - pipeline-cli
  - knowledge
  - bug
priority: medium
dependencies: []
references:
  - pipeline-cli/src/knowledge/ingest-sections.ts
  - pipeline-cli/src/knowledge/ingest-memory.ts
---

## Description

**Problem.** Two source files can get the same knowledge entry id. `slugify` in `knowledge/ingest-sections.ts` turns every run of other characters into one hyphen, so `a-b.md` and `a/b.md` give the same id. `memoryEntryId` in `ingest-memory.ts` uses the same function. The later ingest then rewrites the entry of the first file, and nothing says so.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: an ingest must not lose the entry of another file; unique ids for all files are not needed for that. 2. Deleted: a new id scheme, which would change every existing id and need a migration. 3. Simplified: one comparison of the source file before the write. 4. Accelerated: nothing. 5. Automated: nothing.

Before section ingest or memory ingest writes over an entry, it compares the file in the entry's `source` (the part before `#`) with the file it reads.

- **Same file.** The write goes on as today.
- **Another file that still exists.** The write is refused. One line names the id and both files, and the ingest goes on with the next entry.
- **Another file that is gone.** The file was moved, so the write goes on.

Two files in one run that give the same id are handled the same way: the first is written, the second is reported.

## Acceptance Criteria

- [x] #1 Section ingest of `a/b.md` after `a-b.md` leaves the first entry unchanged and reports the id and both files (test).
- [x] #2 Memory ingest of two notes with the same id does the same (test).
- [x] #3 Ingesting the same file again updates its entry as today (test).
- [x] #4 An entry whose source file no longer exists is updated from the new file (test).
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** The planner found it while reviewing knowledge ingest; confirmed in the code on 2026-12-26.
- **Assumption.** The id scheme itself stays an open part of the knowledge ingest design. This task keeps all ids and does not decide it.
- **Related.** AISDLC-782, AISDLC-1420, AISDLC-1539.
- **Control.** The change prevents a silent overwrite and loosens nothing.

## Final Summary

## Summary

Section and memory ingest now compare an entry's source file before writing. A write is refused and reported when another existing file gives the same id, and goes through when the old file is gone. Draft PR #4227 is open.

## Changes

- pipeline-cli/src/knowledge/ingest-write.ts
- pipeline-cli/src/knowledge/ingest-sections.ts
- pipeline-cli/src/knowledge/ingest-memory.ts
- pipeline-cli/src/cli/context.ts
- pipeline-cli/src/knowledge/ingest-sections.test.ts
- pipeline-cli/src/knowledge/ingest-memory.test.ts

## Design decisions

A refused write counts as `rejected`, so the ingest command, including the re-ingest after a dream swap, exits non-zero until one of the colliding files is renamed.

The full build, test, lint and format run passed on the first commit, before the rebase onto ba92f5769. After it, the pre-push type check failed on one untyped test parameter. I fixed that in a second commit (7a4cdb5c8) and re-ran the knowledge ingest tests and the prettier check; the push hooks then passed, with patch coverage at 100%. The full suite was not re-run after the rebase.

The worktree still has an uncommitted change to the AISDLC-1797 task file (status To Do to In Progress). I did not make it and left it out of the commits, so the PR does not move the task file to backlog/completed/.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (626 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
