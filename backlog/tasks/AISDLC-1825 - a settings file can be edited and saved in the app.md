---
id: AISDLC-1825
title: 'feat(desktop-app): a settings file can be edited and saved in the app'
status: To Do
assignee: []
created_date: '2026-12-27'
labels:
  - desktop-app
priority: medium
dependencies:
  - AISDLC-1824
  - AISDLC-1822
references:
  - desktop-app/DESIGN.md
  - control-contract/src/calls.ts
  - control-service/src/config-files.ts
dispatchable: false
dispatchableReason: >-
  Waits on the operator to approve the mockup of the settings editor screen (DEC-0704, step 6).
blocked:
  reason: >-
    Waits on the operator to approve the mockup of the settings editor screen (DEC-0704, step 6).
---

## Description

**Problem.** The Settings screen is read-only, so a settings change needs a terminal.

**Cause.** The screen has no editor, no place for errors and no way to show what a save will change.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a YAML editor with checks covers every file; forms come later. 2. Deleted: a second copy of the validation rules in the app. 3. Simplified: one editor for all files. 4. Accelerated: errors show while a person types. 5. Automated: nothing.

- Follow the approved mockup. Edit the text on main and show the difference before a save.
- Show the errors of the service next to their lines. A save is possible only without errors.
- A file without a check, and `config-version.yaml`, stay read-only and say why.
- After a save show the pull request, the state of its review and that a person must release it. When the review did not start, say so and offer to start it.
- When main changed meanwhile, keep the text of the person and show the new version.

## Acceptance Criteria

- [ ] #1 The operator has approved the mockup, and the approval is recorded.
- [ ] #2 A person can edit a file, see the difference and save it, and gets a link to the pull request (test).
- [ ] #3 An error is shown at its line and blocks the save (test).
- [ ] #4 A read-only file cannot be edited and shows the reason (test).
- [ ] #5 A change on main during the edit loses no text (test).
- [ ] #6 The editor works with the keyboard and has names for screen readers (test).
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Decision.** DEC-0704 (settings editor: held draft pull request plus a task that targets it).
- **Origin.** The operator asked for a settings editor and chose on 2026-12-27 that a save opens a pull request.
- **Design.** The planner draws the mockup; the operator approves it before this task starts.
- **Knowledge store.** `cli-context query` returned no entries for the settings editor on 2026-12-27.
