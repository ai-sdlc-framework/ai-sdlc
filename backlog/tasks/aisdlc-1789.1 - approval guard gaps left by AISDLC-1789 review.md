---
id: AISDLC-1789.1
title: 'fix(plugin): the approval guard closes the gaps the AISDLC-1789 review found'
status: To Do
assignee: []
created_date: '2026-12-26'
labels:
  - plugin
  - governance
  - bug
priority: medium
dependencies:
  - AISDLC-1789
parentTaskId: AISDLC-1789
references:
  - ai-sdlc-plugin/hooks/lib/approval-fence.js
  - ai-sdlc-plugin/hooks/lib/approval-fence.test.mjs
---

## Description

**Problem.** The reviews of PR 4186 (AISDLC-1789) found forms of an approving command that the guard still lets through. The reviewers found them by reading the code and, in part, by comparing decisions; reproduce each one in a test first.

- `gh api &>/dev/null repos/o/r/pulls/1/reviews -f event=APPROVE`, also with plain `>`, and with the redirect attached to the endpoint. `checkGhApi` reads the redirect as the endpoint or as part of it. Older than AISDLC-1789.
- `echo \>|gh pr review 1 --approve`: `separates()` reads an escaped `>` as part of `>|`. Introduced by AISDLC-1789.
- `echo $((1<<X))`, then the approval on its own line, then a line `X`: the shift opens a heredoc. Older than AISDLC-1789.
- `gh alias set ok pr\ review\ --approve`: the alias rule reads only the raw text.
- `gh alias import <file>`: the file content is not read, although the header says an import is checked.

**Test gaps.** No test pins the backslash skip in `splitHeredocs` (`echo \<<X` form) or the `<`/`>` lookbehind for `&` (`2>&1` before `-f event=APPROVE`).

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: the approval is a person's act (AISDLC-1758), so each form must be refused. 2. Deleted: nothing. 3. Simplified: redirects are dropped from the words in one place; the other rules read parsed words. 4. Accelerated: nothing. 5. Automated: the test file holds every form above, last.

## Acceptance Criteria

- [ ] #1 Each command in the problem list is refused (tests), or the header names it as a known limit (file import only).
- [ ] #2 The two test gaps are pinned by refused cases.
- [ ] #3 The pass cases of AISDLC-1789 still pass.
- [ ] #4 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
