---
id: AISDLC-1913
title: 'feat(desktop-app): a project extension can be edited, added, removed or copied from a plugin'
status: To Do
assignee: []
created_date: '2026-12-29'
labels:
  - desktop-app
  - rfc-0073
priority: low
dependencies:
  - AISDLC-1825
  - AISDLC-1910
  - AISDLC-1912
assumes: [RFC-0073, RFC-0066]
references:
  - spec/rfcs/RFC-0073-extensions-manager.md
  - desktop-app/DESIGN.md
  - desktop-app/src/views/index.tsx
  - desktop-app/src/views/write.ts
  - desktop-app/src/gallery/sample-api.ts
  - docs/operations/control-service-runbook.md
dispatchable: false
dispatchableReason: >-
  Waits on the operator to approve the complete mockup: editor, add flow, difference, confirmation and errors (RFC-0073, Screen).
blocked:
  reason: >-
    Waits on the operator to approve the complete mockup: editor, add flow, difference, confirmation and errors (RFC-0073, Screen).
---

## Description

**Problem.** The Extensions screen can only read. A change to a project item needs a terminal.

**Cause.** The screen has no editor, no difference and no confirmation.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: project items only, because their route has a review. 2. Deleted: a choice of how to save; the source decides. 3. Simplified: the editor and difference view of AISDLC-1825 are used again. 4. Accelerated: "Copy to this project" starts from the plugin's text. 5. Automated: nothing.

- Follow the approved mockup. Show the route before a person edits.
- Edit, add and remove a project item. A skill can have several files in one save. Removing a skill names every file that goes.
- "Copy to this project" is offered only for a kind with a tested result, and says what the copy does: replaces the plugin's item, sits beside it, or runs a second time.
- Each write needs a confirmation that shows the exact change. After it, show the pull request and say that a person must release it.
- Say that a change applies to sessions started after it has landed, and offer the existing restart.
- When main changed meanwhile, keep the text of the person and show the difference.
- Show the last recorded writes.

## Acceptance Criteria

- [ ] #1 The operator has approved the complete mockup, and the approval is recorded.
- [ ] #2 A person can edit, add and remove a project item, and gets a link to the pull request (test).
- [ ] #3 No write is sent before the confirmation that shows the exact change (test).
- [ ] #4 The copy button is absent for a kind without a tested result and states the result for the others (test).
- [ ] #5 User, plugin and ignored items and MCP servers have no edit action and show the reason (test).
- [ ] #6 A change on main during the edit loses no text (test).
- [ ] #7 The last writes are listed with time, author, item and pull request (test).
- [ ] #8 All of it works with the keyboard and a screen reader; the PR has light and dark screenshots.
- [ ] #9 The runbook describes the steps.
- [ ] #10 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0073, Phase 3 and "Screen", signed by the operator; DEC-0743 (confirmation, log and list) and DEC-0704.
- **Pending review.** DEC-0743 is provisional until the security reviewer has checked the wider hook rule (AISDLC-1911).
- **Dependency on AISDLC-1825.** Its editor and difference view are used again here.
