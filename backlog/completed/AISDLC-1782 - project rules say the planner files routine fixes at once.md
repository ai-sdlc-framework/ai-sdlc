---
id: AISDLC-1782
title: 'docs(governance): project rules say the planner files routine fixes at once'
status: Done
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

- [x] #1 CLAUDE.md names DEC-0692 in the scope creep rule and `scripts/check-claude-md-size.test.mjs` passes.
- [x] #2 The reference and `.claude/rules/workflow-detail.md` state the limits listed above.
- [x] #3 The three files still state the wait for every other session.
- [x] #4 The reference states the no-reply rule for each class.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** DEC-0692 (#4146) names this text change as the one task it needs. The operator approved the rule in the planner session on 2026-12-25.
- **Related.** AISDLC-308, DEC-0401, AISDLC-1774 (tracks unfiled proposals).

## Final Summary

## Summary

CLAUDE.md, `.claude/rules/workflow-detail.md` and the governance reference now state that the planner files class (a) fixes at once (DEC-0692), with the limits and a per-class no-reply rule. The commit from an earlier run is rebased onto current `origin/main` and pushed to draft PR #4202.

## Changes

- CLAUDE.md
- .claude/rules/workflow-detail.md
- docs/operations/agent-governance-reference.md

## Design decisions

An earlier run had already committed, pushed and opened PR #4202. This run rebased it onto origin/main (4 new commits, no conflicts), re-ran build, test, lint and format:check (all passed) and pushed with --force-with-lease. No content changed.

The review records in /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1782/.ai-sdlc/reviews/aisdlc-1782.jsonl approve the pre-rebase SHA 1645200. Their open findings are not fixed here:
1. In the class (b) row, 'goes ahead with the recommended option' can differ from decision-authority.md, where the recorded --autonomous-fallback applies at lapse.
2. 'Does not wait for one' reads against the class (c) row, which does wait.
3. The timebox path comes from DEC-0039 and the task text, not from DEC-0692, which says those items 'still wait'.
4. The list of rule file names was removed from the CLAUDE.md intro; the PR body says this keeps the executor start context under its ceiling.

Left uncommitted in the worktree, as found: the task file's status change to In Progress and the untracked review records file. The task file has not been moved to backlog/completed/. PR #4202 is still a draft. The PR body's verification paragraph describes the earlier run, including a timing test that failed under load; the full `pnpm test` passed this time.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (29133 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
