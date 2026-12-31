---
id: AISDLC-1943
title: >-
  feat(ci): the substrate gate checks the schema, preserved locks and field
  classes
status: Done
assignee: []
created_date: '2026-12-29'
labels:
  - rfc-0028
  - substrate
priority: medium
dependencies:
  - AISDLC-1942
references:
  - spec/rfcs/RFC-0028-engineering-axis-substrate-enforcement.md
  - scripts/check-substrate-contract.mjs
  - spec/schemas/substrate-contract.v1.schema.json
  - .ai-sdlc/dark-code-baseline.json
  - docs/tutorials/13-authoring-substrate-contract.md
assumes:
  - RFC-0028
drift_status: flagged
drift_checked: '2026-12-31'
drift_log:
  - date: '2026-12-31'
    type: ref-deleted
    detail: >-
      Referenced file no longer exists:
      orchestrator/src/substrate/identity-class.ts
    resolution: flagged
  - date: '2026-12-31'
    type: dep-resolved
    detail: Dependency AISDLC-1942 has been completed
    resolution: flagged
---

## Description

**Problem.** The gate never validates a contract against its schema, so a field with no named consumer or default passes. The schema rejects the `council`, `compliance` and `markerKeys` blocks that the gate reads, and has no cadence or cross-soul policy block. A compliance lock can be removed on update. The field classification in `identity-class.ts` has no caller.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: RFC-0028 3.1, 3.2, 5 and 7.1 are approved and unenforced. 2. Deleted: the dark `identity-class.ts` module, its test and baseline entry. 3. Simplified: one schema and one gate. 4. Accelerated: the gate and schema exist. 5. Automated last.

- Schema: add the four sub-contracts of 3.1 (council, cadence, compliance, cross-soul policy with its four scoring rules), `markerKeys`, and locked booleans as `const: true`.
- Gate: validate each contract against the schema (add `ajv` to the root dev dependencies); fail a `namedConsumer` whose file does not exist.
- Gate: fail when a lock present on the base ref is missing or loosened.
- Gate: hold the canonical core and evolving names of 7.1; fail a canonical field with the wrong class and a novel field marked evolving.
- Update the tutorial.

## Acceptance Criteria

- [x] #1 A fixture field without `namedConsumer` or `defaultFallback` fails; a consumer path that does not exist fails.
- [x] #2 A full four-block fixture passes; one without cross-soul policy fails.
- [x] #3 Removing a lock that the base ref has fails.
- [x] #4 `observerCooldownMs` marked evolving passes, a director field marked evolving fails, a novel evolving field fails.
- [x] #5 With no `substrate-contracts/` directory the gate passes.
- [x] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** RFC-0028 3.1, 3.2, 5, 6 and 7.1. Design sign-off on the RFC is pending (Morgan Hirtle).
- **Not covered.** Tightening of numeric caps between parent and child souls: the contract has no parent field. Rescoring on a field change: no contract-change event exists.

## Final Summary

## Summary

Fixed the round 1 critical finding. The substrate gate's git calls and its decision-emission child now strip all seven git repository variables, including GIT_PREFIX, GIT_OBJECT_DIRECTORY and GIT_ALTERNATE_OBJECT_DIRECTORIES.

## Changes

- scripts/check-substrate-contract.mjs

## Design decisions

Committed but not pushed, because the PR already exists and the orchestrator pushes in a resumed round; the branch was already up to date with origin/main. The variable list is inline rather than imported from scripts/pre-push-patch-coverage.mjs, because substrate-contract-ci-gate.test.mjs copies the gate script into a fixture on its own and failed (2 of 3) with the import. The decision-emission child had the same inheritance and is fixed too. The untracked .ai-sdlc/reviews/aisdlc-1943.jsonl was left alone.

## Verification

- `pnpm build` — passed
- `pnpm test` — passed (9982 passed)
- `pnpm lint` — passed
- `pnpm format:check` — passed

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
