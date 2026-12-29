---
id: AISDLC-1867
title: 'feat(orchestrator): a linked decision record raises the Human Curve score'
status: To Do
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

- [ ] #1 A test shows that a Backlog task referencing an existing decision file gets `hcDecision` 1.
- [ ] #2 A test shows that a reference to a missing decision file, and no reference, give 0.
- [ ] #3 A test shows that a GitHub body with `Implements ADR-012` gives 1, and a bare mention of `ADR-012` gives 0.
- [ ] #4 Existing scores for items without a linked decision are unchanged (existing tests pass without edits to their expectations).
- [ ] #5 `priority.md` states the rule.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** RFC-0040 sections 4.3 and 4.4, approved by the operator on 2026-12-28.
- **Review pending.** The RFC sign-off of Alexander Kline (Product owner) is open. The change raises scores only for items with a linked decision and is easy to reverse.
- **Related.** AISDLC-1775 built the explicit-priority rule; the design signal exists under RFC-0008.
