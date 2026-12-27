---
id: AISDLC-1826
title: 'feat(desktop-app): settings files with a schema can be edited as a form'
status: To Do
assignee: []
created_date: '2026-12-27'
labels:
  - desktop-app
priority: low
dependencies:
  - AISDLC-1825
references:
  - desktop-app/DESIGN.md
  - control-service/src/config-files.ts
dispatchable: false
dispatchableReason: >-
  Waits on the operator to approve the mockup of the settings editor screen (DEC-0704, step 6).
blocked:
  reason: >-
    Waits on the operator to approve the mockup of the settings editor screen (DEC-0704, step 6).
---

## Description

**Problem.** Editing YAML needs knowledge of the keys and their allowed values.

**Cause.** The app shows the text of a file and does not use the schemas that describe it.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the operator asked for forms or at least an editor, so forms come after the editor. 2. Deleted: forms made by hand for each file. 3. Simplified: fields come from the schema. 4. Accelerated: nothing. 5. Automated: a new key in a schema gets a field without new code.

- For a file with a schema, show fields with their description, allowed values and error. The person can change between form and text at any time.
- A field changes only its own value in the text; comments, order and layout stay.
- A part of a schema that has no fitting field stays editable as text.
- Saving is the same call and the same difference view as in AISDLC-1825.

## Acceptance Criteria

- [ ] #1 The operator has approved the mockup of the form, and the approval is recorded.
- [ ] #2 A change of one field changes only that value; every other byte stays (test).
- [ ] #3 Form and text show the same values after a change in either (test).
- [ ] #4 A value that is not allowed shows its error at the field (test).
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Decision.** DEC-0704 (settings editor: held draft pull request plus a task that targets it).
- **Origin.** The operator asked for a settings editor and chose on 2026-12-27 that a save opens a pull request.
- **Knowledge store.** `cli-context query` returned no entries for the settings editor on 2026-12-27.
