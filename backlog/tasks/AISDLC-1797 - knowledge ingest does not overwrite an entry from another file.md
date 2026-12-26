---
id: AISDLC-1797
title: 'fix(pipeline-cli): knowledge ingest does not overwrite an entry from another file'
status: To Do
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

- [ ] #1 Section ingest of `a/b.md` after `a-b.md` leaves the first entry unchanged and reports the id and both files (test).
- [ ] #2 Memory ingest of two notes with the same id does the same (test).
- [ ] #3 Ingesting the same file again updates its entry as today (test).
- [ ] #4 An entry whose source file no longer exists is updated from the new file (test).
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** The planner found it while reviewing knowledge ingest; confirmed in the code on 2026-12-26.
- **Assumption.** The id scheme itself stays an open part of the knowledge ingest design. This task keeps all ids and does not decide it.
- **Related.** AISDLC-782, AISDLC-1420, AISDLC-1539.
- **Control.** The change prevents a silent overwrite and loosens nothing.
