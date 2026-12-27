---
id: AISDLC-1775
title: 'fix(orchestrator): priority labels score by one shared rule that ignores case'
status: Done
assignee: []
created_date: '2026-12-25'
labels:
  - orchestrator
  - ppa
  - bug
priority: low
dependencies: []
assumes:
  - RFC-0040
references:
  - orchestrator/src/admission-hc.ts
  - orchestrator/src/admission-hc.test.ts
  - orchestrator/src/backlog-adapter.ts
  - orchestrator/src/admission-score.ts
---

## Description

**Problem.** `deriveHcExplicit` in `admission-hc.ts` counts only the exact labels `high`, `P0`, `critical`, `low` and `backlog`. `p0` and `priority:p0` score zero, as if the item had no priority. DEC-0682 settled the rule; no task carries it out.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: DEC-0682 did that. 2. Deleted: the exact-case comparison. 3. Simplified: one shared rule for both trackers, without configuration. 4. Accelerated: nothing to do. 5. Automated: a table test covers every spelling.

- **Rule (DEC-0682).** Ignoring case, `p0` to `p3`, `priority:pN` and `priority/pN` score 1, 0.5, 0 and -0.5.
- **Words.** `critical` and `high` stay 1, `low` and `backlog` stay -1, and `medium` is 0, so no item scored today changes. The task priority field uses the same values.
- **Several labels.** The highest score wins, as today.

## Acceptance Criteria

- [x] #1 Every spelling in the rule gives the stated score, in upper and lower case, from a label and from the priority field (table test).
- [x] #2 Each label that scores today keeps its score (test).
- [x] #3 An item without a priority label scores 0 (test).
- [x] #4 The operator documentation of the score lists the rule.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Proposed earlier by the planner and never filed; the operator approved filing it in the planner session on 2026-12-25, after a check of the code on main.
- **Related.** DEC-0682, RFC-0040 (draft; only its answered first question is used), RFC-0008.

## Final Summary

## Summary

The admission score's explicit-priority signal now uses one case-insensitive rule (DEC-0682) for priority labels and the task priority field, documented in docs/api-reference/priority.md. Draft PR #4232 is open.

## Changes

- orchestrator/src/admission-hc.ts
- orchestrator/src/admission-hc.test.ts
- orchestrator/src/admission-score.ts
- orchestrator/src/backlog-adapter.ts
- orchestrator/src/backlog-adapter.test.ts
- docs/api-reference/priority.md
- backlog/tasks/AISDLC-1775 - priority labels score by one shared rule.md

## Design decisions

Behaviour choice to review: the priority field counts only when no label states a priority, so a `backlog`-labelled task with field `medium` stays at -1. With several labels the highest score wins, so the mixes `low`+`p3` and `low`+`medium` now score above -1. The task priority field reaches the rule through a new `backlogContext.priorityField`. The backlog adapter's separate 0-to-1 `explicitPriority` override is unchanged. The full verify ran before the commit and the rebase onto origin/main; the pre-push patch coverage passed at 100%. `npx backlog-drift check` lists 41 issues and exits 1; a text search of its output found no `error` lines. The commit includes the task file's status change from To Do to In Progress, which was already in the worktree; the file has not been moved to backlog/completed/.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (401 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
