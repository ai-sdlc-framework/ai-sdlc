---
id: AISDLC-1824
title: 'feat(control-service): the control service can propose a settings change'
status: To Do
assignee: []
created_date: '2026-12-27'
labels:
  - control-service
  - control-contract
  - governance
priority: high
dependencies:
  - AISDLC-1823
  - AISDLC-1815
references:
  - control-contract/src/calls.ts
  - control-service/src/writes.ts
  - control-service/src/writes.test.ts
  - control-service/src/config-files.ts
  - ai-sdlc-plugin/hooks/lib/role-tool-policy.js
---

## Description

**Problem.** The desktop app can read settings but has no call to save one.

**Cause.** DEC-0482 left settings edits out of the closed set of write calls. DEC-0704 adds one.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: one call that proposes a change is enough. 2. Deleted: a direct file write. 3. Simplified: the call wraps the function of AISDLC-1823. 4. Accelerated: nothing. 5. Automated: nothing more.

- Add `settings.propose` with a file name from `CONFIG_FILE_NAMES`, the text and the blob sha. Add a read that gives the text of a file on main with its blob sha and its check result; the existing read shows the local copy.
- The call never writes in the main checkout. It returns the pull request, or the errors of the validator.
- Refuse a text that does not fit the request limit with a clear message.
- The hook rule refuses this call for executor, dispatch and planner sessions. The planner and dispatch keep the access to the service that they have now.
- Keep the tests that refuse `settings.edit` and other unknown calls.

## Acceptance Criteria

- [ ] #1 A valid change returns the number of the draft pull request (test).
- [ ] #2 A file name outside the list, a path and a symlink are refused (test).
- [ ] #3 Invalid text returns the errors and pushes nothing (test).
- [ ] #4 The call is refused for executor, dispatch and planner sessions, and other calls of the planner and dispatch still work (test).
- [ ] #5 The main checkout has no changed file after the call (test).
- [ ] #6 The contract version and its documentation name the new calls.
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Decision.** DEC-0704 (settings editor: held draft pull request plus a task that targets it).
- **Origin.** The operator asked for a settings editor and chose on 2026-12-27 that a save opens a pull request.
- **Order.** AISDLC-1815 changes the same contract files, so it goes first.
- **Review.** The call and the hook rule need the security reviewer.
- **Knowledge store.** `cli-context query` returned no entries for the settings editor on 2026-12-27.
