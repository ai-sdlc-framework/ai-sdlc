---
id: AISDLC-1866
title: 'feat(dogfood): triage says which scores rest on defaults, for one item and for a list'
status: Done
assignee: []
created_date: '2026-12-28'
labels:
  - ppa
  - triage
  - rfc-0040
priority: medium
dependencies: []
assumes:
  - RFC-0040
references:
  - spec/rfcs/RFC-0040-ppa-triage-diagnostic-and-human-curve-signal-sources.md
  - dogfood/src/cli-admit.ts
  - dogfood/src/cli-admit.test.ts
  - orchestrator/src/admission-composite.ts
  - orchestrator/src/admission-score.ts
  - orchestrator/src/admission-hc.ts
  - orchestrator/src/backlog-adapter.ts
  - ai-sdlc-plugin/commands/triage.md
  - docs/api-reference/priority.md
---

## Description

**Problem.** An admission score built almost entirely from defaults looks the same as a score built from real signals. `cli-admit` prints the score and the pillar breakdown, and nothing says which inputs were defaults or that no priority label was recognised. Comparing several tasks takes one run per task and a manual comparison.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: DEC-0683 and DEC-0684 did that. 2. Deleted: the `--diagnose` and `--no-diagnose` flags, named batches, and a setup check (DEC-0685). 3. Simplified: one function gives the diagnostic for one item; the batch report counts its results. 4. Accelerated: one command scores a whole list. 5. Automated: nothing new; no workflow or dispatcher calls the scorer.

- **New file `dogfood/src/admit-diagnostics.ts`.** From the admission input, the priority overrides and the scoring result, give for each of soul alignment, demand pressure, market force, execution reality, entropy tax, human curve and calibration: the value, `isDefault` and a short reason. Give the count of dimensions with real input and one recommendation. The command adds the block; the exported scorer's result does not change.
- **Reasons come from the code.** Read `admission-composite.ts` and `admission-score.ts`. Market force and entropy tax are fixed at admission and calibration is not multiplied in, so their reasons must say that, not blame a missing adapter as the example in RFC section 4.1 does. Soul alignment comes from the label table. Complexity has a default of 5.
- **Priority warning (DEC-0685).** When no priority label and no priority field was recognised, the block says so.
- **Always on (DEC-0683).** `cli-admit` always puts `diagnostics` in its JSON. `triage.md` shows it next to the dimensions table.
- **Batch (DEC-0684).** `--report-batch <file>` reads task ids, one per line, for the Backlog tracker. It prints the number scored, the default rate per dimension, the lowest and highest composite and the range, and lists skipped ids. It fails when no id loads. The shape follows RFC section 4.2, with values taken from the code.
- **Reading guide.** Add a short section to `docs/api-reference/priority.md` on how to read a score when most dimensions are defaults.

`bootstrapTier` from the RFC example is not included: the RFC gives no rule for computing it.

## Acceptance Criteria

- [x] #1 A test shows that the `cli-admit` JSON has `diagnostics` with value, `isDefault` and reason for all seven dimensions, without any flag.
- [x] #2 A test shows that a task with no recognised priority label or field gets the warning, and a task labelled `p1` does not.
- [x] #3 A test shows that market force, entropy tax and calibration are reported as not scored at admission.
- [x] #4 A test shows that `scoreIssueForAdmission` returns the same result as before (no `diagnostics` field).
- [x] #5 A test shows that `--report-batch` with three ids, one missing, reports two scored, the default rate per dimension, the composite range and the skipped id.
- [x] #6 A test shows that `--report-batch` exits non-zero when no id loads.
- [x] #7 `triage.md` shows the diagnostics, and `priority.md` has the reading guide.
- [x] #8 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** RFC-0040, approved by the operator on 2026-12-28. Decisions DEC-0683, DEC-0684 and DEC-0685.
- **Review pending.** Those decisions are provisional until Alexander Kline (Product owner, RFC author) reviews. The change adds output and is easy to reverse.
- **Related.** AISDLC-1775 built the shared priority label rule (DEC-0682).

## Final Summary

## Summary

cli-admit now always reports diagnostics for all seven dimensions, with a warning when no priority is recognised. The new --report-batch mode summarises default rates, the composite range and skipped ids for a list of Backlog tasks. triage.md and priority.md are updated, and draft PR #4407 is open.

## Changes

- ai-sdlc-plugin/commands/triage.md
- docs/api-reference/priority.md
- dogfood/src/admit-diagnostics.ts
- dogfood/src/admit-diagnostics.test.ts
- dogfood/src/cli-admit.ts
- dogfood/src/cli-admit.test.ts
- orchestrator/src/admission-hc.ts
- orchestrator/src/index.ts

## Design decisions

cli-verify passed before the last commit, a test-only fix for a cleanup race that the pre-push coverage run caught. After it, the two affected test files, the prettier check and the pre-push gate passed (patch coverage 98.13%). The two uncovered lines are hasRecognisedPriority in orchestrator/src/admission-hc.ts, which is exercised only by dogfood tests. A Backlog task with no acceptance criteria gets complexity 1 from the existing mapper, not the neutral 5; diagnostics report it as a default and scoring is unchanged. The task file's status change to In Progress is still uncommitted in the worktree and I did not move it to backlog/completed/.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (34 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
