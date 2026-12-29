---
id: AISDLC-1955
title: 'feat(orchestrator): journey declarations and state references are checked on every pull request'
status: To Do
assignee: []
created_date: '2026-12-29'
labels:
  - rfc-0018
  - journey
  - orchestrator
  - ci
priority: medium
dependencies: []
references:
  - spec/rfcs/RFC-0018-in-soul-journey-pattern.md
  - orchestrator/src/journey/inheritance-validator.ts
  - orchestrator/src/journey/state-id-drift-rule.ts
  - orchestrator/src/tessellation/rule-registry.ts
  - orchestrator/src/config.ts
  - orchestrator/src/cli/index.ts
  - spec/schemas/journey-config.v1.schema.json
  - .github/workflows/ai-sdlc-gate.yml
  - .ai-sdlc/dark-code-baseline.json
assumes:
  - RFC-0018
dispatchable: false
dispatchableReason: >-
  Waits on Morgan Hirtle (Design) to sign RFC-0018, and on the operator's merge of that sign-off (DEC-0440).
blocked:
  reason: >-
    Waits on Morgan Hirtle (Design) to sign RFC-0018, and on the operator's merge of that sign-off (DEC-0440).
---

## Description

**Problem.** The journey declaration validator and the journey state-ID drift rule are built and tested, but nothing runs them. Both are listed as dark modules in `.ai-sdlc/dark-code-baseline.json`. A pull request can lower a journey's accessibility floor, change `declaredAt`, pass the journey limit or reference a removed state, and nothing reports it.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: RFC-0018 section 6.2 and OQ-6 and OQ-7 (v0.4.1) say these checks run on the pull request, comparing base and head. It stands. 2. Deleted: a new scanner or a new validator; both exist. 3. Simplified: one command for both checks. 4. Accelerated: the author sees the finding on the pull request. 5. Automated last: one CI step runs the command.

- New command in `orchestrator/src/cli/commands/` (for example `ai-sdlc journey check --base <ref>`), registered in `cli/index.ts`.
- Read the Design Intent Documents at base and head with the existing config loader and `.ai-sdlc/journey-config.yaml` when present.
- Run `validateJourneyDeclarations` and `compareJourneyDeclarationRevisions`. Blocking violations exit non-zero. Advisories, including `wcag-version-not-latest`, are printed and do not fail.
- Register `JourneyStateIdDriftRule` in the existing registry and dispatch it over the source files the soul declares as substrate. Its findings are reported at the rule's severity; only `high` fails the run (RFC-0028 OQ-7.2).
- A repository with no `journeys[]` exits 0 and says that nothing was checked.
- One step in `ai-sdlc-gate.yml` that feeds `ai-sdlc/pr-ready`. Remove the two entries from the dark-code baseline.

**Not in this task.** Admission scoring (AISDLC-1956), the three RFC-0009 drift rules, and AST techniques beyond what the rule already has.

## Acceptance Criteria

- [ ] #1 A fixture journey below its parent WCAG floor makes the command exit non-zero and names the journey.
- [ ] #2 A fixture that changes `declaredAt` between base and head exits non-zero; adding a new journey passes.
- [ ] #3 Adding a 2.1 journey prints `wcag-version-not-latest` and exits 0; an unchanged one prints nothing.
- [ ] #4 A reference to a removed state ID is reported as `journey-state-id-drift`.
- [ ] #5 With no journeys the command exits 0 and says nothing was checked.
- [ ] #6 The CI job runs the command, and `pnpm dark-code:check` passes with both entries removed.
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** RFC approved by the operator on 2026-12-28; follow-up to AISDLC-465, 467, 1400, 1402 and 1403, which built the logic.
- **Pending review.** Design Authority review of the v0.4.1 Engineering amendment (OQ-6 and OQ-7) is listed as pending in the RFC.
