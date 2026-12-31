---
id: AISDLC-1933
title: 'fix(pipeline-cli): the verdict check enforces the repository independence policy'
status: In Progress
assignee: []
created_date: '2026-12-29'
labels:
  - rfc-0046
  - attestation
  - pipeline-cli
  - governance
priority: medium
dependencies: []
references:
  - spec/rfcs/RFC-0046-attested-reviewer-independence.md
  - spec/rfcs/RFC-0061-review-verdict-gate-outside-the-branch.md
  - pipeline-cli/src/attestation/verdict-cli.ts
  - pipeline-cli/src/attestation/verdict-check.ts
  - pipeline-cli/src/attestation/independence-policy.ts
  - .github/workflows/ai-sdlc-gate.yml
  - docs/operations/independence-policy.md
  - docs/concepts/reviewer-independence.md
assumes:
  - RFC-0046
---

## Description

**Problem.** RFC-0046 OQ-5 lets a repository require a minimum reviewer independence tier in `.ai-sdlc/independence-policy.yaml`, enforced through `ai-sdlc/pr-ready` or a local ship step. Today the policy file is ignored in both. `cli-attestation verdict-check` reads only its `--required-tier` flag (`verdict-cli.ts`), and neither `ai-sdlc-gate.yml` nor the gate that `ai-sdlc init` scaffolds (`init-templates.ts`) passes it. Only the consumer reusable workflow reads the file, through `check-policy-floor.mjs`. `loadIndependencePolicy` has no non-test caller. The runbook still tells adopters to run `cli-attestation independence-policy` and describes an `independence-policy-gate` job; AISDLC-1173 removed both.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: RFC-0046 OQ-5 requires an enforceable per-repo knob, and RFC-0061 OQ-6 moved only the carrier and kept the checker enforcing the required tier. It stands. 2. Deleted: no new subcommand, workflow job or second comparison; the parts of `independence-policy.ts` that nothing calls after this change (`evaluateIndependencePolicy`, `isolatedTierAvailable`, the file-system loader) go, with their tests. 3. Simplified: the one check that every surface already runs reads the policy. 4. Accelerated: injected runner tests, no live PR. 5. Automated: no new automation; the existing gate picks it up.

- In `verdict-cli.ts`, read `.ai-sdlc/independence-policy.yaml` from the BASE ref with `git show`, as `securityReviewAlwaysAt` does for the review config, so a PR cannot loosen its own policy. Parse it with `parseIndependencePolicyYaml`.
- The required tier is the stricter of the policy value and `--required-tier`.
- No file at the base ref means `none`. A file that cannot be parsed fails the check with a non-zero exit and a message naming the file. A `git show` failure for any reason other than a missing file also fails.
- The `tier-short` detail names the policy file when the file set the tier.
- Update `docs/operations/independence-policy.md` to the one command `cli-attestation verdict-check`, and remove the removed subcommand, the removed gate job and the CI-only signing key from it and from `docs/concepts/reviewer-independence.md`. State what RFC-0061 OQ-6 decided: `isolated` is set only on records the CI clean-room path issues, so a repository that requires `isolated` fails every locally reviewed PR.

**Not in this task.** A producer of the `isolated` tier for trusted PRs (RFC-0061 OQ-6 limits that tier to the clean-room path), and changes to `check-policy-floor.mjs`, which still guards consumers pinned to an older CLI. The scaffolded gate installs a published CLI version, so adopters get this after a release and a version bump.

## Acceptance Criteria

- [ ] #1 With `requiredTier: attested` at the base ref and no `--required-tier`, a record whose lowest reviewer tier is `none` returns `tier-short` and a non-zero exit, and a record with every reviewer `attested` returns `ok` (test).
- [ ] #2 A policy file changed or deleted only on the head ref does not change the result (test).
- [ ] #3 The stricter of policy and flag wins in both directions (test).
- [ ] #4 With no policy file the result is the same as today (test), and a malformed file fails the check (test).
- [ ] #5 A record carried forward from an earlier head is held to the same tier (test).
- [ ] #6 `docs/operations/independence-policy.md` names no `cli-attestation` subcommand that does not exist, and `pnpm dark-code:check` passes.
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Origin.** Audit of signed RFCs on 2026-12-29. RFC-0046 is signed by Engineering, Operator and Product; Design is pending.
- **Authority.** Tightening, class (a): it applies a policy the repository owner wrote. This repository has no policy file, so its own gate behaves as before.
- **History.** AISDLC-591 built the policy and a gate job; AISDLC-1173 replaced the envelope check with the verdict check and the file was not carried over.
