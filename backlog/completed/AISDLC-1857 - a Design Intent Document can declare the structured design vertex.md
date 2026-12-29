---
id: AISDLC-1857
title: 'feat(reference): a Design Intent Document can declare the structured design vertex'
status: Done
assignee: []
created_date: '2026-12-28'
labels:
  - rfc-0027
  - design
  - reference
priority: medium
dependencies: []
references:
  - spec/rfcs/RFC-0027-design-coherence-drift-detection.md
  - spec/schemas/design-intent-document.schema.json
  - reference/src/core/types.ts
  - reference/src/reconciler/design-intent-reconciler.ts
  - orchestrator/src/journey/inheritance-validator.ts
  - spec/rfcs/RFC-0009-tessellated-design-intent-documents.md
  - spec/glossary.md
assumes:
  - RFC-0027
---

## Description

**Problem.** `triad.design` has `additionalProperties: false` and only `authority`, `inheritsFrom`, `imperatives` and `overrides`. An accessibility floor, component policy or interaction principle can only be free text, and journeys have no parent floor to be checked against.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: RFC-0009 condition C3 asks for structure, and the Design Authority ratified Part A. It stands. 2. Deleted: voice tokens and a second copy of token or catalog values. 3. Simplified: five optional fields that point to existing sources. 4. Accelerated: Part A ships before the drift rule. 5. Automated last: validation only.

- Add `accessibilityFloor`, `componentPolicy`, `authoredAgainst`, `voiceRef` and `principles` as in section 6.1, with the matching types.
- Validate floor inheritance (platform, soul, journey; tighten-only) and emit `AccessibilityFloorInheritanceViolation`. Feed the soul floor to the existing journey validator as the parent floor. Variants inherit.
- Walk the five new fields in identity-field flattening with their default `identityClass`; on the first reconcile after upgrade, seed them without events.
- Add a lint advisory for imperatives that look like one of the new fields.
- Update the RFC-0009 C3 record as in section 5.1.6 and add glossary terms.

## Acceptance Criteria

- [x] #1 Existing example DIDs validate unchanged; a `principles` entry marked `deterministic` without `ruleRef` is rejected.
- [x] #2 A soul or journey that lowers a parent floor value is rejected with `AccessibilityFloorInheritanceViolation`; raising it passes.
- [x] #3 Reconciling an existing DID after upgrade emits no identity-change event.
- [x] #4 Changing a `core` field afterwards emits `CoreIdentityChanged`.
- [x] #5 The lint flags `accessibility-floor: WCAG-AA` written as an imperative.
- [x] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** RFC approved by the operator on 2026-12-28; Part A can ship ahead of Part B (section 9).
- **Pending review.** All RFC-0027 open-question answers are Provisional until the Design Authority (and for OQ-5 and OQ-8 the Product Authority) confirms.

## Final Summary

## Summary

Fixed the review finding: journeys declared under `spec.variants[].journeys` are now checked against the inherited accessibility floor, with a test for a variant journey. The branch is rebased onto origin/main and pushed to draft PR #4383.

## Changes

- orchestrator/src/journey/accessibility-floor.ts
- orchestrator/src/journey/accessibility-floor.test.ts

## Design decisions

cli-verify exited 0 with the fix in place, before the rebase onto the newer origin/main. After the rebase, `pnpm install --frozen-lockfile`, `pnpm build`, the accessibility-floor tests (9 passed) and the pre-push gates passed, with patch coverage at 99.40%. The first push attempt after the rebase failed in control-service typecheck on stale build output, and passed after reinstalling and rebuilding. The dark-code check reports that orchestrator/src/journey/inheritance-validator.ts is now reachable and its baseline entry can be removed; I left the baseline unchanged. The minor review findings were not addressed, since only the major one was in the feedback. The uncommitted task status change and the untracked .ai-sdlc/reviews/aisdlc-1857.jsonl in the worktree were left as they were.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (5225 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
