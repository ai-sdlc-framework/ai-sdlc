---
id: AISDLC-1574
title: publish the control contract and control service packages
status: To Do
assignee: []
created_date: '2026-12-13'
labels:
  - rfc-0066
  - release
  - control-service
  - operator
dependencies:
  - AISDLC-1561
references:
  - spec/rfcs/RFC-0066-local-control-service-and-desktop-app.md
  - .github/workflows/release.yml
priority: low
dispatchable: false
dispatchableReason: >-
  Operator precondition (class c: accounts and credentials): npm trusted
  publishers for @ai-sdlc/control-contract and @ai-sdlc/control-service, and the
  operator's word that the first version is published. Flip when the operator
  records both.
blocked:
  reason: >-
    Waits on the operator: npm trusted publishers for the two new packages (as
    AISDLC-1542, DEC-0476) and the decision to publish the first version.
drift_status: flagged
drift_checked: '2026-12-24'
drift_log:
  - date: '2026-12-24'
    type: dep-resolved
    detail: Dependency AISDLC-1561 has been completed
    resolution: flagged
---

## Description

AISDLC-1560 creates `@ai-sdlc/control-contract` and `@ai-sdlc/control-service` as private workspace packages, and `cli-hierarchy service install` (AISDLC-1561) finds the service by resolving it. Inside this repository that works through the workspace. An adopter who installs `@ai-sdlc/pipeline-cli` from npm has no service to resolve until the two packages are published.

**Blocked on the operator.** Publishing a new package under the `@ai-sdlc` scope needs an npm trusted publisher registered for it by the operator (the same precondition as AISDLC-1542, DEC-0476: accounts and credentials, class c). Whether the first version is published at all, or stays a from-source install, is also the operator's call.

**Scope, once unblocked.**

- Remove `private: true` from both packages, add them to the release configuration and the release content allowlist, and to `release.yml` with provenance, as the existing packages are.
- `control-service` keeps `node-pty` as an optional dependency; the published `pipeline-cli` still has no hard dependency on either package.
- `cli-hierarchy service install` names the install command for the published package when the service cannot be resolved.
- CHANGELOG.md is owned by release-please and is not edited.

## Acceptance Criteria

- [ ] #1 The operator's record that the trusted publishers exist for both packages is cited in the PR body.
- [ ] #2 Both packages are in the release configuration and pass the release content allowlist check.
- [ ] #3 A dry-run pack of each package contains its built files and no test fixture or source map of secrets; the PR body shows the file lists.
- [ ] #4 In a temporary directory, installing the packed `pipeline-cli` and the packed `control-service` lets `cli-hierarchy service status` resolve the service (scripted check, output in the PR body).
- [ ] #5 The diff does not touch `CHANGELOG.md`.

## Context

- **Knowledge store.** `cli-context query` for "desktop app control service", "library seams hierarchy status", "tauri websocket terminal" and "dashboard terminal UI removal" returned no entries on 2026-12-13.
- **Source.** RFC-0066 (Signed Off, Engineering + Operator, 2026-12-13; #3467), section "Design Details" (new packages); AISDLC-1560 and AISDLC-1561.
- **Decisions.** DEC-0476 (npm trusted publishers are an operator precondition), DEC-0488 (open source, in this repository).
- **Plan.** One of the RFC-0066 implementation tasks AISDLC-1554 to AISDLC-1574, filed together on the operator's instruction of 2026-12-13 (sign off, then file).
