---
id: AISDLC-1933.1
title: 'fix(pipeline-cli): independence policy parses CRLF files and local readers apply it'
status: To Do
assignee: []
created_date: '2026-12-31'
labels:
  - rfc-0046
  - attestation
  - pipeline-cli
dependencies:
  - AISDLC-1933
references:
  - pipeline-cli/src/attestation/independence-policy.ts
  - pipeline-cli/src/attestation/verdict-check.ts
  - pipeline-cli/src/attestation/verdict-cli.ts
  - pipeline-cli/src/next-step/head-envelope.ts
  - pipeline-cli/src/hierarchy/reconcile.ts
  - docs/operations/independence-policy.md
  - .github/actions/verify-attestation-base/check-policy-floor.mjs
---

## Description

**Problem.** Review of PR #4544 (AISDLC-1933) found gaps left after the verdict check started reading `.ai-sdlc/independence-policy.yaml`.

- A policy file with CRLF line endings and any comment fails to parse: the comment pattern does not match before `\r`. Every PR in such a repository then returns `policy-invalid`, including the PR that fixes the file, because the policy is read at the base ref.
- `checkHeadVerdict` (`head-envelope.ts`), `taskCarryForward` (`cli/pr.ts`), `kpi/pr-alarms.ts`, `fork-merge` and the reconciler (`verdictValidDespiteRedCheck`) judge records without the policy tier, so they read a `tier-short` record as reviewed.

**Five-step.** Requirement: RFC-0046 OQ-5 needs the knob to be enforceable and not to lock a repository out. Delete: no new command or job. Simplify: read the tier through the one loader everywhere. Accelerate: injected runner tests. Automate: nothing new.

## Acceptance Criteria

- [ ] #1 A CRLF policy file with whole-line and trailing comments parses to the same tier as the LF file (test).
- [ ] #2 Each local reader listed above applies the base-ref policy tier, so a `tier-short` record is not reported as reviewed (test).
- [ ] #3 Comparing an unknown reviewer tier against a required tier refuses the record (test).
- [ ] #4 With two earlier records (older attested, newer none) under `requiredTier: attested`, carry-forward returns `ok-carried` from the older head (test).
- [ ] #5 The runbook and `adopter-attestation-verify-ci.md` state the stricter-of rule, and that the base policy must be at or above the `required-independence-tier` input; the `check-policy-floor.mjs` header names no nonexistent subcommand.
- [ ] #6 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
