---
id: AISDLC-1946
title: 'fix(orchestrator): validate reports contradicting and shadowed autonomy rules'
status: Done
assignee: []
created_date: '2026-12-29'
labels:
  - rfc-0062
  - phase-1
  - config-validation
priority: high
dependencies: []
references:
  - spec/rfcs/RFC-0062-algorithm-improvement-directions.md
  - orchestrator/src/validate-config.ts
  - orchestrator/src/cli/commands/validate.ts
  - spec/schemas/autonomy-policy.schema.json
  - docs/operations/policy-consistency-check.md
assumes:
  - RFC-0062
---

## Description

**Problem.** RFC-0062 OQ-6 asks for a bounded consistency check at config validation. AISDLC-1215 put it inside the terminal UI, and AISDLC-1569 deleted the terminal UI with it. `ai-sdlc validate` checks schemas only, and the runbook still describes a check that does not exist.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: contradictory rules are a silent misconfiguration, so it stands. 2. Deleted: the reachability part, which needs gate conditions that the QualityGate schema cannot express (see Context). 3. Simplified: a pairwise check inside the existing validator. 4. Accelerated: the contradiction code is in git history at `17143f5b5^`. 5. Automated last.

- New module `orchestrator/src/policy-consistency.ts` (new): in each AutonomyPolicy level, report a path both allowed and blocked (contradiction) and an allowed path wholly covered by a blocked glob (shadowed). A broad allow with a narrower block stays valid.
- `validateConfigFiles` runs it after schema validation.
- On a finding, write the two rule ids and a witness path under `compliance/policy-consistency/`.
- Correct the runbook: name the command and remove the reachability text.

## Acceptance Criteria

- [x] #1 A fixture with one path allowed and blocked makes `ai-sdlc validate` exit 1, and the artefact names both rule ids and a witness path.
- [x] #2 An allowed path under a blocked glob is reported as shadowed.
- [x] #3 An allow of `**` with a block of `.ai-sdlc/**` passes.
- [x] #4 A valid config writes no artefact; `package.json` gains no dependency.
- [x] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** RFC-0062 OQ-6 (DEC-0390).
- **Not covered.** Reachability of enforcement levels with `maxPolicyVariables` needs a gate condition field that `quality-gate.schema.json` does not have. The planner decides that shape before it is built.

## Final Summary

`ai-sdlc validate` now reports contradicting and shadowed AutonomyPolicy rules and writes the artefact under `compliance/policy-consistency/`. The reachability check is not restored (see Context).
