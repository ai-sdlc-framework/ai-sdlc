---
id: AISDLC-1977
title: 'fix(pipeline-cli): memory dream apply keeps live changes to files that are not notes'
status: Done
assignee: []
created_date: '2026-12-30'
labels:
  - memory
  - data-loss
priority: high
dependencies: []
references:
  - pipeline-cli/src/memory-dream/apply.ts
  - pipeline-cli/src/memory-dream/run.ts
  - pipeline-cli/src/memory-dream/recover.ts
  - pipeline-cli/src/memory-dream/memory-dream.test.ts
  - docs/operations/memory-dream.md
assumes:
  - RFC-0069
dispatchable: true
---

## Description

**Problem.** `cli-memory-dream apply` replaces the live memory folder with the output of an earlier run. It carries over notes that changed since the run, and nothing else:

- **Other files.** `run` copies every file that is not a note into the output (`carryForwardUntouched` in `run.ts`). `applyDream` in `apply.ts` compares only `live.notes` with the snapshot. A file such as `handoff_ledger_planner.jsonl` that a session appended to between run and apply goes back to its older content, and a file created in that time disappears from the live folder.
- **Index lines.** `MEMORY.md` is rebuilt at run time. An index line edited after the run, for a note that did not change, is lost.
- **Recovered folders.** `recover` writes only notes and the index into its output, so applying that output removes every other file from the live folder.

The old content is still in `<memory>.dream-versions/`, but only the last three versions are kept and apply does not report the difference.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a dream owns the notes, the index and what it archives; it has no reason to change any other file. 2. Deleted: nothing found to delete. 3. Simplified: for files the dream does not own the live copy always wins, so they need no hash in the snapshot. 4. Accelerated: nothing; the folder is small. 5. Automated last: apply does this by itself, with no flag.

- In `applyDream`, inside the lock and directly before the swap, bring the output in line with the live folder for every entry that is not a note, the index or `archive/`: copy the live version over the output, and remove an entry that no longer exists live.
- For `archive/`, keep the files this run archived, and take every other archive file from the live folder.
- For the index, keep a line that was changed or added live since the run started, when its note is still in the output. `run` and `recover` record the index lines at run start in the meta file. A meta file without them (an output made before this fix) still applies, without index carry-over.
- List the carried files in `carriedOver`, so the command prints them. Print names only, never content.

## Acceptance Criteria

- [x] #1 A test appends to a `.jsonl` file after the run; after apply the live file has the appended line and the result lists the file.
- [x] #2 A test creates a file and a subfolder after the run; both exist after apply.
- [x] #3 A test deletes a file that is not a note after the run; apply does not bring it back.
- [x] #4 A test adds an archive file live after the run; after apply it exists beside the files this run archived.
- [x] #5 A test edits an index line of an unchanged note after the run; the edited line is in `MEMORY.md` after apply, once.
- [x] #6 A test applies the output of `recover`; files that are not notes are still in the live folder.
- [x] #7 A meta file without the recorded index lines still applies.
- [x] #8 `undo` after such an apply restores the previous folder, with a test.
- [x] #9 "Apply and undo" in `docs/operations/memory-dream.md` says what apply carries over.

## Context

- DEC-0513 and DEC-0516: answers to open questions of RFC-0069, the memory lifecycle RFC (draft in PR #4518). A nightly run makes the time between run and apply longer, so this fix comes first.
- AISDLC-729 built run, apply and undo; AISDLC-1131 added `recover`.

## Final Summary

## Summary

Fixed both round 1 findings. `apply` now recreates live links with `symlinkSync`, including links to folders, and never removes a file through a linked parent folder in the output.

## Changes

- pipeline-cli/src/memory-dream/apply.ts
- pipeline-cli/src/memory-dream/other-files.ts
- pipeline-cli/src/memory-dream/memory-dream.test.ts

## Design decisions

Committed but not pushed, since this is a resumed round and the orchestrator pushes. I added tests for a link to a folder added after the run, a relative folder link in an older output, and a folder moved outside and replaced by a link. I also applied the same parent-folder check to the removal of `archive/<note>` in apply.ts, with a test, so a linked `archive/` folder cannot lose files. `pnpm build` and `cli-verify` passed (affected tests, lint, format check); the patch-coverage step ran against the previous commit, fd8dc1725, not this one. I left the backlog task file's status edit and `.ai-sdlc/reviews/aisdlc-1977.jsonl` uncommitted because they are not my changes.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (20014 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
