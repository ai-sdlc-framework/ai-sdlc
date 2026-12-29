---
id: AISDLC-1899
title: 'fix(desktop-app): decision, task and knowledge text reads correctly'
status: In Progress
assignee: []
created_date: '2026-12-29'
labels:
  - desktop-app
  - bug
dependencies: []
references:
  - desktop-app/src/views/DecisionsView.tsx
  - desktop-app/src/views/RfcsView.tsx
  - desktop-app/src/views/KnowledgeView.tsx
  - desktop-app/src/views/KnowledgeView.module.css
  - desktop-app/src/home/WaitingHome.tsx
priority: medium
dispatchable: true
---

## Description

**Problem.** The agent runs of AISDLC-1856 (PR #4427) found text that is wrong or cannot be read.

1. **A decision body shows raw Markdown.** Confirmed: `DecisionsView.tsx` renders `spec.body` with `SafeText`, while plans, tasks and memories use `Markdown`.
2. **A failed task shows as `queued` in its plan** and as `failed` on the board and under Waiting for you. Reported by both runs, not reproduced by the planner.
3. **Long unbroken titles are cut off** under Waiting for you, and make the decision detail scroll sideways. Reported by both runs, not reproduced by the planner.
4. **Wrong wording.** Confirmed: "Routed to not routed" (`Routed to {tier ?? 'not routed'}`) and "Research requested now ago" (`since()` adds "ago" to "now"). Reported: "1 entries".
5. **The "Re-verify." label breaks into one- and two-letter lines** in a knowledge entry. Reported by both runs.

## Context

`cli-context query "desktop app layout"` returned no knowledge entries. Related: AISDLC-1856.

## Fix

**Five-step review (requirements first).**
1. Requirement questioned: a decision is answered from its text, so the text must be readable; two states for one task make both doubtful.
2. Deleted: the separate plain rendering of a decision body.
3. Simplified: one Markdown component and one source for the state of a task.
4. Accelerated: nothing.
5. Automated last: tests on the seeded data.

The Markdown component must keep the protection that `SafeText` gives against untrusted text. If it does not, say so in the pull request and keep that protection.

## Acceptance Criteria

- [ ] AC-1: a decision body with a table and a code block shows a table and a code block (test).
- [ ] AC-2: a decision body with raw HTML, a script and a `javascript:` link runs nothing and gives no such link (test).
- [ ] AC-3: a task whose last run failed has the same state in its plan, on the board and under Waiting for you (test that fails on the current code).
- [ ] AC-4: an unbroken 200 character title wraps under Waiting for you and in the decision heading, with no sideways scrolling (end-to-end test).
- [ ] AC-5: the app shows "Not routed", "Research requested just now" and "1 entry" in those cases (tests).
- [ ] AC-6: the "Re-verify." label is on one line at 1440x900 (end-to-end test).
