---
id: AISDLC-1782
title: 'docs(governance): project rules say the planner files routine fixes at once'
status: In Progress
assignee: []
created_date: '2026-12-26'
labels:
  - docs
  - governance
priority: high
dependencies: []
references:
  - CLAUDE.md
  - .claude/rules/workflow-detail.md
  - docs/operations/agent-governance-reference.md
---

## Description

**Problem.** DEC-0692 lets the planner session file a task for a routine fix at once and report it. CLAUDE.md, `.claude/rules/workflow-detail.md` and `docs/operations/agent-governance-reference.md` still state only the wait of AISDLC-308, so a planner session that has not read the record keeps waiting. On 2026-12-26 a planner session did so again, and the operator said that no reply to a proposal does not mean no.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a rule that loads in every session must match the decision on main. 2. Deleted: nothing; the wait stays for every other session. 3. Simplified: one sentence in CLAUDE.md, the detail in the reference. 4. Accelerated: the planner no longer asks for each routine fix. 5. Automated: nothing.

- **CLAUDE.md.** In the scope creep rule, add one sentence: the planner files a class (a) fix at once after a duplicate check and reports it in its next reply (DEC-0692). Keep the file inside its size budget.
- **No reply.** The reference says that an unanswered recommendation does not wait for a reply: class (a) is filed or done at once, and class (b), including a design choice or a changed scope, is recorded with a timebox and goes ahead with the recommended option when it ends. Only class (c) and posts to other people wait for the operator. An explicit no or hold stands.
- **Reference and workflow detail.** State the limits of the record: class (b), a changed scope of existing work and any design choice are not filed at once but go through the timebox above; class (c) waits; chores, spikes and inline review fixes get no task; watchdog gap tasks stay under DEC-0401; every other session keeps the wait. Say that the report is notice, not a gate.
- **No code change.** `scripts/check-pr-governance.mjs` stays as it is.

## Acceptance Criteria

- [ ] #1 CLAUDE.md names DEC-0692 in the scope creep rule and `scripts/check-claude-md-size.test.mjs` passes.
- [ ] #2 The reference and `.claude/rules/workflow-detail.md` state the limits listed above.
- [ ] #3 The three files still state the wait for every other session.
- [ ] #4 The reference states the no-reply rule for each class.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** DEC-0692 (#4146) names this text change as the one task it needs. The operator approved the rule in the planner session on 2026-12-25.
- **Related.** AISDLC-308, DEC-0401, AISDLC-1774 (tracks unfiled proposals).
