---
id: AISDLC-1702
title: "feat(ci): release workflow checks npm trusted publishers without publishing"
status: Done
priority: medium
labels:
  - ci
  - release
dependencies: []
references:
  - .github/workflows/release.yml
  - .github/workflows/__tests__/release-npm-oidc.test.mjs
  - scripts/check-publishable-package-configs.mjs
  - docs/operations/release-flow.md
---

## Description

A missing or expired npm trusted publisher is found only when a release publishes. For 0.55.0 (Release run 51388381852, job 158777377737) `publish-npm` installed, built and tested for about 13 minutes, then stopped at the first package with `404 Not Found - PUT .../@ai-sdlc%2freference`. The error does not mention the trusted publisher. The publish succeeded on the second attempt, after the operator recreated the publishers.

npm does not verify a trusted publisher when it is saved, and a new one expires unless its first publish succeeds within 2 days ([npm docs](https://docs.npmjs.com/trusted-publishers)). The operator asked for a check that does not publish, on every push to main and before each publish, that names the package and the fix.

**How it can be checked.** The npm client first trades the GitHub OIDC token for a short-lived token for one package, and publishes in a later request. The exchange is a POST to the path `/-/npm/v1/oidc/token/exchange/package/<escaped name>` on the npm registry host, with the OIDC token (audience `npm:registry.npmjs.org`) as bearer; success is 201 ([npm API docs](https://api-docs.npmjs.com/), and `lib/utils/oidc.js` in npm 11.21.3). npm matches the workflow file name, so the check must run from `release.yml`.

**Not known.** We have not run the exchange on its own. npm lists 400, 401 and 404 as errors but does not say which one means "no matching trusted publisher". A successful exchange shows that npm accepts this workflow for the package; it does not prove that the later publish succeeds.

## Context

- Knowledge store: `cli-context query` for "npm trusted publisher" and "npm release publishing" returned no entries on 2026-12-23.
- Related: AISDLC-1542 (trusted publishing), AISDLC-1574 (adds two packages; their publishers are created only when their release is ready, because of the 2-day limit).

**Five-step review (requirements first).** 1. Requirement questioned: the need is to learn of a broken publisher before a release depends on it, with the cause named; this is an operator request. 2. Delete: no scheduled workflow, no stored token, no second trusted publisher for another workflow file. 3. Simplify: one job serves both moments, because `publish-npm` waits for it; the package list comes from the workspace, not a second list. 4. Accelerate: the job needs no install or build, so a release fails early instead of after the full test run. 5. Automate: the check runs on the existing push trigger.

**Fix.** Add a job `npm-trust-check` to `release.yml` that runs a script under `scripts/` for every workspace package that is not private, and make `publish-npm` need it.

- For each package, request a GitHub OIDC token and do the exchange. Check all packages before failing, so one run lists every broken one.
- A 4xx answer other than 429 fails the job. The message names the package, the status, npm's message, and the fix: on npmjs.com, delete and recreate the package's trusted publisher (repository `ai-sdlc-framework/ai-sdlc`, workflow `release.yml`, no environment), then publish within 2 days.
- A network error, 429 or 5xx, after a small fixed number of retries, is a warning that says the package could not be checked. It does not fail the job, so an npm outage cannot look like a broken publisher.
- Mask both tokens before anything else is logged, never print or store them, and discard the npm token.

## Acceptance Criteria

- [x] #1 `release.yml` has the job `npm-trust-check`, limited to this repository, on push to main and on manual runs, with only `contents: read` and `id-token: write`, and no dependency install.
- [x] #2 `publish-npm` needs `npm-trust-check` and does not start when it fails; its existing release and `force_publish` conditions still hold.
- [x] #3 The package list is derived from the workspace; a test shows that a private package is left out and a newly public one is included.
- [x] #4 Tests with a fake token issuer and registry cover: all accepted; two rejected packages both named with the fix in one run; 429, 5xx and network error give a warning and exit 0.
- [x] #5 A test shows that neither token appears in the output outside the mask command, and that the script sends no request other than the token request and the exchange.
- [x] #6 `docs/operations/release-flow.md` describes the check, the 2-day limit, and creating a new package's publisher only when its release is ready.
- [x] #7 The PR body says that the real exchange is first proven by the Release run after the merge, and that npm's status for a missing publisher is not documented.
- [x] #8 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

release.yml now has an npm-trust-check job that exchanges a GitHub OIDC token with npm for each publishable package without publishing, and publish-npm needs it. A dependency-free script, tests and release-flow docs are included.

## Changes

- .github/workflows/release.yml
- .github/workflows/__tests__/release-npm-oidc.test.mjs
- scripts/check-npm-trusted-publishers.mjs
- scripts/check-npm-trusted-publishers.test.mjs
- docs/operations/release-flow.md
- backlog/tasks/AISDLC-1702 - release workflow checks npm trusted publishers without publishing.md

## Design decisions

The real npm token exchange has not been run; the Release run after the merge is its first proof, and npm does not document the status for a missing publisher. Any 4xx other than 408 and 429 is treated as a rejection, so an unexpected 4xx would block publish-npm. The task file is still in backlog/tasks/ (status In Progress): the pre-push task-move hook reported it as not found and did not move it, so finalize needs to move it to backlog/completed/ in this PR.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (> bash scripts/check-knowledge-scope.sh)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 3 reviews approved (harness: code-reviewer=claude-code, test-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
