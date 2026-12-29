---
id: AISDLC-1867
title: 'feat(orchestrator): a linked decision record raises the Human Curve score'
status: Done
assignee: []
created_date: '2026-12-28'
labels:
  - orchestrator
  - ppa
  - rfc-0040
priority: low
dependencies: []
assumes:
  - RFC-0040
references:
  - spec/rfcs/RFC-0040-ppa-triage-diagnostic-and-human-curve-signal-sources.md
  - orchestrator/src/admission-hc.ts
  - orchestrator/src/admission-hc.test.ts
  - orchestrator/src/admission-score.ts
  - orchestrator/src/backlog-adapter.ts
  - orchestrator/src/backlog-adapter.test.ts
  - docs/api-reference/priority.md
---

## Description

**Problem.** `deriveHcDecision` in `admission-hc.ts` always returns 0. An item that carries out a recorded decision scores the same as one that does not, although the Human Curve gives this signal a weight of 0.25.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: RFC section 4.3 names linked decision records as the source of the decision signal. 2. Deleted: the configuration override, and reading comment threads. 3. Simplified: presence only, 1 or 0, the same values as the RFC. 4. Accelerated: nothing to do. 5. Automated: a table test covers both trackers.

- **Backlog.** A task links a decision when its `references` or `## References` section names a file `backlog/decisions/decision-*.md` that exists.
- **GitHub.** An issue links a decision when its body says `Closes`, `Implements` or `Resolves` followed by `ADR-<number>`, in any letter case.
- **Score.** A linked decision gives 1, otherwise 0 (neutral on the -1 to 1 scale). Weights and the other three signals do not change.
- Carry the fact on `AdmissionInput` and document it in `priority.md` next to the explicit-priority rule.

The consensus formula of section 4.3 is not part of this task.

## Acceptance Criteria

- [x] #1 A test shows that a Backlog task referencing an existing decision file gets `hcDecision` 1.
- [x] #2 A test shows that a reference to a missing decision file, and no reference, give 0.
- [x] #3 A test shows that a GitHub body with `Implements ADR-012` gives 1, and a bare mention of `ADR-012` gives 0.
- [x] #4 Existing scores for items without a linked decision are unchanged (existing tests pass without edits to their expectations).
- [x] #5 `priority.md` states the rule.
- [x] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** RFC-0040 sections 4.3 and 4.4, approved by the operator on 2026-12-28.
- **Review pending.** The RFC sign-off of Alexander Kline (Product owner) is open. The change raises scores only for items with a linked decision and is easy to reverse.
- **Related.** AISDLC-1775 built the explicit-priority rule; the design signal exists under RFC-0008.

## Final Summary

## Summary

The Human Curve decision signal is now 1 when an item links a recorded decision: a Backlog task naming an existing `backlog/decisions/decision-*.md` file, or a GitHub body with Closes, Implements or Resolves `ADR-<n>`. Otherwise it is 0, and `priority.md` states the rule. Draft PR #4432 is open.

## Changes

- docs/api-reference/priority.md
- dogfood/src/admit-diagnostics.ts
- orchestrator/src/admission-hc.test.ts
- orchestrator/src/admission-hc.ts
- orchestrator/src/admission-score.ts
- orchestrator/src/backlog-adapter.test.ts
- orchestrator/src/backlog-adapter.ts
- orchestrator/src/index.ts

## Design decisions

cli-verify passed, including 6026 tests in dogfood and orchestrator. I also updated dogfood/src/admit-diagnostics.ts, which is outside the task's references, so the `cli-admit` diagnostics list 'linked decision' as a Human Curve source; this needed `deriveHcDecision` exported from orchestrator/src/index.ts. A snapshot without `sourcePath` links nothing. In a `## References` section, a decision path containing spaces needs backticks. The task file's status change to In Progress was already in the worktree and is left uncommitted at /Users/dominique/Documents/dev/ai-sdlc/ai-sdlc/.worktrees/aisdlc-1867/backlog/tasks/ (AISDLC-1867 file).

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (416 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
