---
id: AISDLC-1542
title: "Publish npm packages by trusted publishing (OIDC) with no NPM_TOKEN"
status: To Do
priority: medium
labels:
  - ci
  - release
dependencies: []
references:
  - .github/workflows/release.yml
---

## Description

The v0.51.0 npm publish failed on 2026-12-09 (Release run 48354415997, `E404` on the PUT for `@ai-sdlc/reference`). The cause was the `NPM_TOKEN` repository secret, set 2026-09-08. npm caps a granular write token at 90 days, so it expired. The operator rotated it at 17:33Z and the planner re-ran `release.yml` with `force_publish=true`. The token will expire again within 90 days, and an expired token is only noticed when a release fails to publish.

npm trusted publishing lets a GitHub Actions job publish with a short-lived OIDC credential, so there is no long-lived token to store or rotate. The `publish-npm` job in `.github/workflows/release.yml` already has `id-token: write` (used today for `--provenance`). It still passes `NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}` to `pnpm -r publish --no-git-checks --provenance`.

Packages published by `pnpm -r publish` (every non-private workspace package): `@ai-sdlc/plugin-mcp-server`, `@ai-sdlc/conformance`, `@ai-sdlc/mcp-advisor`, `@ai-sdlc/orchestrator`, `@ai-sdlc/pipeline-cli`, `@ai-sdlc/reference`, `@ai-sdlc/sdk`.

**Pre-conditions:** the operator has added a trusted publisher on npmjs.com for each of the seven packages above (repository `ai-sdlc-framework/ai-sdlc`, workflow file `release.yml`, no environment) and has said so in this task or to the planner. This is an action only the operator's npm identity can perform. Until it is done, removing the token breaks publishing; the developer stops and returns `prUrl: null` naming this pre-condition.

**Fix.**

**Five-step review (requirements first).** 1. Requirement questioned: the release job must publish the seven packages with provenance; a stored token is not a requirement, only one way to authenticate. 2. Delete: remove `NODE_AUTH_TOKEN` and the `NPM_TOKEN` dependency from the publish step. 3. Simplify: keep `pnpm -r publish` if the pinned pnpm version supports OIDC trusted publishing; otherwise make the smallest change that does (a pnpm upgrade, or `npm publish` per package with npm >= 11.5.1 installed in the job). State which and why in the PR. 4. Accelerate: a release publishes with nothing to rotate. 5. Automate: a workflow test pins that the publish step reads no `NPM_TOKEN` and that the job keeps `id-token: write`.

- Remove `NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}` from the publish step. Keep `--provenance` and `NPM_CONFIG_PROVENANCE`.
- Make sure the npm client that performs the publish supports trusted publishing (npm >= 11.5.1, or a pnpm version documented to support it). The job uses `actions/setup-node` with `node-version: 22`, whose bundled npm may be older.
- Update the `force_publish` comment at the top of `release.yml`, which names a bad or expired `NPM_TOKEN` as the reason for the recovery path.
- Leave the `NPM_TOKEN` secret in place. The operator deletes it, and may set the npm packages to disallow token publishing, after the first release published by OIDC succeeds.

## Acceptance Criteria

- [ ] #1 The `publish-npm` job in `.github/workflows/release.yml` references no `NPM_TOKEN` secret and keeps `permissions: id-token: write`.
- [ ] #2 The npm client that runs the publish supports trusted publishing; the PR names the version and the doc that states support.
- [ ] #3 Publishing still sets provenance for every package.
- [ ] #4 A workflow test fails if `NPM_TOKEN` is reintroduced into the publish step or `id-token: write` is removed.
- [ ] #5 The `force_publish` comment no longer describes token expiry as the expected failure.
- [ ] #6 The PR body tells the operator to delete the `NPM_TOKEN` secret after the first successful OIDC publish.

## Context

No knowledge entries matched (`cli-context query "npm publish token release"` returned none). Source: planner handoff 2026-12-09 (failed v0.51.0 publish, operator token rotation at 17:33Z, operator asked for this task the same day).
