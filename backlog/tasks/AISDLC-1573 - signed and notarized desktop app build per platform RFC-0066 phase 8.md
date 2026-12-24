---
id: AISDLC-1573
title: signed and notarized desktop app build per platform (RFC-0066 phase 8)
status: To Do
assignee: []
created_date: '2026-12-13'
labels:
  - rfc-0066
  - phase-8
  - desktop-app
  - ci
  - operator
dependencies:
  - AISDLC-1562
references:
  - spec/rfcs/RFC-0066-local-control-service-and-desktop-app.md
  - .github/workflows/ci.yml
priority: low
dispatchable: false
dispatchableReason: >-
  Operator precondition (class c: account, money, credentials): a signing
  account for the Tauri build, on macOS a paid Apple Developer Program
  membership, and its credentials in a secret store. Flip when the operator
  records both.
blocked:
  reason: >-
    Waits on the operator's signing account and its credentials (RFC-0066 OQ-1,
    class c). Until then the desktop app build stays unsigned.
drift_status: flagged
drift_checked: '2026-12-24'
drift_log:
  - date: '2026-12-24'
    type: dep-resolved
    detail: Dependency AISDLC-1562 has been completed
    resolution: flagged
---

## Description

RFC-0066 Implementation Plan phase 8: "The signed, notarized build per platform. It waits for the operator's signing account (class c, see OQ-1)." OQ-1 (DEC-0490): a signed, notarized build needs a signing account, which on macOS is a paid Apple Developer Program membership (99 USD per membership year). Until it exists the build is unsigned.

**Blocked on the operator.** An account, a payment and credentials are class (c): only the operator can create the signing account and put its credentials where CI can use them. Nothing in this task is started before the operator records that the account exists and how its credentials are provided.

**Scope, once unblocked.**

- A release workflow for `desktop-app/` that builds, signs and notarizes the macOS app with the operator's credentials, read from the secret store the operator names. No credential is written to the repository, a log or an artifact.
- Other platforms: build what the operator asks for when unblocking; each platform's signing requirement is stated in the PR body from its primary documentation.
- The unsigned development build of AISDLC-1562 keeps working for a contributor with no credentials, and a PR from a fork never receives the signing secrets.
- An update feed and a tray icon are not decided by the RFC and are not built.

## Acceptance Criteria

- [ ] #1 The operator's record that the signing account exists, and where its credentials live, is cited in the PR body.
- [ ] #2 A workflow run produces a signed, notarized macOS build; the PR body links the run and shows the verification command's output on the artifact.
- [ ] #3 The workflow does not run with secrets on a PR from a fork, and no step prints a credential (review of the workflow by the security reviewer).
- [ ] #4 The unsigned development build still succeeds without any secret (CI run linked).
- [ ] #5 The runbook (AISDLC-1571) says where a signed build is published and how to verify it.

## Context

- **Knowledge store.** `cli-context query` for "desktop app control service", "library seams hierarchy status", "tauri websocket terminal" and "dashboard terminal UI removal" returned no entries on 2026-12-13.
- **Source.** RFC-0066 (Signed Off, Engineering + Operator, 2026-12-13; #3467), OQ-1, Implementation Plan phase 8.
- **Decisions.** DEC-0490 (Tauri; the signing account is open and the operator's, class c).
- **Plan.** One of the RFC-0066 implementation tasks AISDLC-1554 to AISDLC-1574, filed together on the operator's instruction of 2026-12-13 (sign off, then file).
