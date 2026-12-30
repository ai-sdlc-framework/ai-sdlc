---
id: AISDLC-1929
title: 'feat(ucvg): the declared compliance posture sets the sandbox driver and makes the gate mandatory'
status: In Progress
assignee: []
created_date: '2026-12-29'
labels:
  - pipeline-cli
  - security
  - rfc-0043
  - rfc-0022
dependencies: []
priority: high
assumes: [RFC-0043, RFC-0022]
references:
  - spec/rfcs/RFC-0043-untrusted-contributor-pr-verification.md
  - spec/rfcs/RFC-0022-compliance-posture-audit-surface.md
  - orchestrator/src/compliance/loader.ts
  - pipeline-cli/src/pipeline/sandbox-runner.ts
  - pipeline-cli/src/cli/ucvg.ts
  - .github/workflows/untrusted-pr-gate.yml
  - docs/operations/untrusted-contributor-pr-verification.md
---

## Description

**Problem.** An adopter who declares HIPAA, FedRAMP High or PCI-DSS Level 1 in `.ai-sdlc/compliance.yaml` gets neither effect RFC-0043 promises. The MicroVM override fires only from a `complianceRegime` key in `.ai-sdlc/untrusted-pr-gate.yaml` (`loadSandboxConfig`), and the gate engages only when `AI_SDLC_UNTRUSTED_PR_GATE` is set. Nothing in the gate reads the posture.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: goal G7 and OQ-5 require both effects. 2. Deleted: a second place to declare the regime as the normal path. 3. Simplified: read the posture once, from the base branch, with the existing loader rules. 4. Accelerated: no new config. 5. Automated last: the posture only tightens.

- Read `.ai-sdlc/compliance.yaml` from the base branch in the gate. A missing file changes nothing; an invalid file fails the run.
- The stricter of the posture regime and the gate-config regime feeds `resolveEffectiveDriver`.
- A posture with `attestationRequired: true` and `reviewerAuthorityModel: allowlist+role` engages the gate even when the repository variable is off.
- The posture never makes an author trusted and never turns the gate off. `reviewerAuthorityModel: open` changes nothing here.

## Acceptance Criteria

- [ ] #1 With a HIPAA posture and no regime in the gate config, the effective driver is `microvm` and a host without it is refused (test).
- [ ] #2 With the mandatory combination and the variable off, the gate runs for a fork PR (workflow test).
- [ ] #3 With no posture file, driver, trust result and flag behaviour are unchanged (test).
- [ ] #4 A posture file added or edited only in the PR head has no effect (test).
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0043 Signed Off; goal G7, Stage 0 and OQ-5 resolution (2026-06-02). Tightening only.
- **State on main (2026-12-29).** `runClassify` passes a fixed `reviewerAuthorityModel: 'allowlist'`; `loadCompliancePosture` has no caller in the gate.
- **Note.** The workflow file is under a protected path; the security reviewer reads the change.
