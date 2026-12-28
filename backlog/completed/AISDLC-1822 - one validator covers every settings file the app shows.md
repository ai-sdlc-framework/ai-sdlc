---
id: AISDLC-1822
title: 'feat: one validator covers every settings file the app shows'
status: Done
assignee: []
created_date: '2026-12-27'
labels:
  - orchestrator
  - control-service
priority: high
dependencies: []
references:
  - control-service/src/config-files.ts
  - reference/src/core/validation.ts
---

## Description

**Problem.** A settings change can be checked only when its file has `apiVersion` and `kind`. `validateConfigFiles` skips the others without a word, so a broken file can look valid.

**Cause.** The files are read by many loaders, and only some of them use a schema. No list says which check belongs to which file.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: only the files the Settings screen shows need this. 2. Deleted: no new schema for a file whose loader already refuses bad input. 3. Simplified: one function, one table of file and check. 4. Accelerated: errors show before a pull request exists. 5. Automated: a test compares the two lists.

- Add one function that takes a file name and a text and returns either valid or a list of errors with a line where one is known.
- For each name in `CONFIG_FILE_NAMES` use its schema where one is used, otherwise the loader that reads it. A loader that falls back to defaults on bad input is not a check; report such a file as having none.
- A file with no check is returned as not checkable, never as valid. `config-version.yaml` is marked read-only, because the migration owns it.
- Reading a text must run nothing from it and change no file.

## Acceptance Criteria

- [x] #1 Every name in `CONFIG_FILE_NAMES` is in the table with a schema, a loader, read-only or no check; a test fails when a name is missing.
- [x] #2 For each file with a check, a test shows that the current file on main is valid and that a wrong type is refused.
- [x] #3 Text that is not valid YAML is refused with a line number (test).
- [x] #4 A file without a check is never reported as valid (test).
- [x] #5 The pull request lists the files that have no check.
- [x] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Decision.** DEC-0704 (settings editor: held draft pull request plus a task that targets it).
- **Origin.** The operator asked for a settings editor and chose on 2026-12-27 that a save opens a pull request.
- **Next.** AISDLC-1823 refuses a save that this function does not accept.
- **Knowledge store.** `cli-context query` returned no entries for the settings editor on 2026-12-27.

## Final Summary

## Summary

Added `validateConfigText(name, text)` in control-service, with one table that gives every name in `CONFIG_FILE_NAMES` a schema, a loader, read-only or no check. It never reports an unchecked file as valid, and refuses invalid YAML with a line number. Opened as draft PR 4284.

## Changes

- control-service/src/validate-config.ts
- control-service/src/validate-config.test.ts
- control-service/src/index.ts
- control-service/package.json
- pipeline-cli/package.json
- reference/src/core/validation.ts
- reference/src/core/index.ts
- pnpm-lock.yaml

## Design decisions

Files with no check: gates.yaml, lifecycle-approvers.yaml, pr-lifecycle.yaml and review-config.yaml. config-version.yaml is read-only. The patch-coverage rule is repeated in control-service because the package cannot import from scripts/, and a test compares it with the script's parser. validateConfigFiles in the orchestrator is unchanged. Build, test, lint, format:check and dark-code:check passed before the final rebase onto origin/main (which added one commit, AISDLC-1817); the full suite was not re-run after it. The pre-push patch-coverage gate passed at 98.61% (the uncovered line is reference/src/core/validation.ts:312, the new wrapper, which is exercised from control-service tests). The task file's status change to In Progress was already in the worktree and is left uncommitted at /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1822/backlog/tasks/; the task file has not been moved to backlog/completed/.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (29461 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
