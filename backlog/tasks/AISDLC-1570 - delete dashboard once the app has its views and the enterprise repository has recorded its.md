---
id: AISDLC-1570
title: >-
  delete dashboard/ once the app has its views and the enterprise repository has
  recorded its plan (RFC-0066 phase 9)
status: To Do
assignee: []
created_date: '2026-12-13'
labels:
  - rfc-0066
  - phase-9
  - removal
  - operator
dependencies:
  - AISDLC-1568
references:
  - spec/rfcs/RFC-0066-local-control-service-and-desktop-app.md
  - dashboard/package.json
  - dashboard/next.config.mjs
  - pnpm-workspace.yaml
  - commitlint.config.mjs
  - eslint.config.mjs
  - scripts/check-pr-patch-coverage.mjs
  - .github/dependabot.yml
  - docs/architecture.md
priority: low
dispatchable: false
dispatchableReason: >-
  Operator precondition (RFC-0066 OQ-6): the enterprise repository must first
  record what it does with @ai-sdlc-enterprise/dashboard; where the enterprise
  analytics pages live is the operator's decision. Flip when the operator names
  that record.
blocked:
  reason: >-
    Waits on two things: the app views (AISDLC-1563, AISDLC-1564, AISDLC-1568)
    and a record in the enterprise repository of what it does with
    @ai-sdlc-enterprise/dashboard. The second is the operator's decision
    (RFC-0066 OQ-6).
drift_status: flagged
drift_checked: '2026-12-24'
drift_log:
  - date: '2026-12-24'
    type: dep-resolved
    detail: Dependency AISDLC-1568 has been completed
    resolution: flagged
---

## Description

RFC-0066 OQ-6 (DEC-0483, confirmed in DEC-0493): "`dashboard/` is deleted once the app has the views this RFC lists and the enterprise repository has recorded what it does with its `@ai-sdlc-enterprise/dashboard` package, which `dashboard/` hosts."

**Two preconditions.** (1) The app has the views: AISDLC-1563, AISDLC-1564 and AISDLC-1568 have landed. (2) The enterprise repository has a record of what it does with `@ai-sdlc-enterprise/dashboard` (`dashboard/next.config.mjs` resolves it optionally). The second is not this repository's to decide: where the enterprise analytics pages live is the operator's (RFC-0066 OQ-6, "Not decided, and the operator's"). This task stays blocked until the operator names that record.

**Scope, once unblocked.**

- Delete `dashboard/` and its entries in `pnpm-workspace.yaml`, the commit scopes, the lint configuration, `scripts/check-pr-patch-coverage.mjs`, `.github/dependabot.yml` and any CI step that builds or tests it. Regenerate the lockfile.
- Remove or rewrite every reference under `docs/` (`docs/architecture.md`, the operations and tutorial pages that mention it). Before deleting a path, run `grep -rl "dashboard/" backlog/` and fix inbound references in the same commit.
- RFC-0060 gets a pointer stating the operator's boundary rule (DEC-0487) and that the open-source `dashboard/` is removed by RFC-0066. No tier row is rewritten.
- The PR body cites the enterprise record by its id.

## Acceptance Criteria

- [ ] #1 The PR body cites the enterprise repository's record on `@ai-sdlc-enterprise/dashboard` and the three landed tasks that supply the views.
- [ ] #2 `dashboard/` does not exist and no workspace, lint, commit-scope, coverage, dependabot or CI file names it (grep in the PR body).
- [ ] #3 `pnpm build`, `pnpm test`, `pnpm lint` and `pnpm format:check` pass without it; the `pretest` build hook in `dogfood/package.json` is untouched.
- [ ] #4 No file under `docs/` or `backlog/tasks/` points at a deleted path; `backlog-drift` passes.
- [ ] #5 RFC-0060 carries the pointer and no changed tier row; `pnpm rfc:check` passes.

## Context

- **Knowledge store.** `cli-context query` for "desktop app control service", "library seams hierarchy status", "tauri websocket terminal" and "dashboard terminal UI removal" returned no entries on 2026-12-13.
- **Source.** RFC-0066 (Signed Off, Engineering + Operator, 2026-12-13; #3467), OQ-6, Implementation Plan phase 9.
- **Decisions.** DEC-0483, confirmed by the operator in DEC-0493; DEC-0487 (the boundary rule). Operator-only and open: where the enterprise analytics pages live.
- **Plan.** One of the RFC-0066 implementation tasks AISDLC-1554 to AISDLC-1574, filed together on the operator's instruction of 2026-12-13 (sign off, then file).
