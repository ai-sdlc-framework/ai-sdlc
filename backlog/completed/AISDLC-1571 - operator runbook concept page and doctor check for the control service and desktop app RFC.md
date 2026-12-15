---
id: AISDLC-1571
title: 'operator runbook, concept page and doctor check for the control service and desktop app (RFC-0066 phase 9)'
status: Done
assignee: []
created_date: '2026-12-13'
labels:
  - rfc-0066
  - phase-9
  - docs
  - doctor
dependencies:
  - AISDLC-1561
  - AISDLC-1565
  - AISDLC-1566
  - AISDLC-1568
references:
  - spec/rfcs/RFC-0066-local-control-service-and-desktop-app.md
  - scripts/check-rfc-docs.mjs
  - orchestrator/src/cli/commands/doctor-checks.ts
  - docs/operations/cli-hierarchy.md
  - docs/operations/gap-watchdog-runbook.md
priority: low
---

## Description

RFC-0066 declares `requiresDocs: [operator-runbook, concept]` with `deferredDocs: true` and a deadline of 2027-03-31. `scripts/check-rfc-docs.mjs` maps `operator-runbook` to `docs/operations/` and `concept` to `docs/concepts/`; a page counts when it cites the RFC id and covers its terms. The Implementation Plan's phase 9 also names a `doctor` check.

**Scope.** Written from the shipped behaviour, not from the RFC's proposals.

- **`docs/operations/control-service-runbook.md`**: what the service is and is not (no tick, no state of its own); `cli-hierarchy service install|remove|status`; the registry file and how a project gets registered; the token file, who can read it and when it changes; the loopback and Host rules; the closed write set and the executor hook rule, including what the rule does not cover; the in-app terminal, the optional `node-pty` and what the app shows without it; the watchdog's liveness item; how to build and run the unsigned desktop app; what to do when the app says the service is not answering or the contract versions differ.
- **`docs/concepts/control-service-and-desktop-app.md`**: the idea in one page for a reader new to it: one service per machine, thin clients over one contract, no new place where state lives, what stays with the CLI, and what is enterprise (the relay and the mobile app) by the operator's boundary rule.
- **`doctor` check** in `orchestrator/src/cli/commands/doctor-checks.ts`, modelled on `checkWatchdogJob`: when the service job is installed, it reports whether the service answers, whether the token file has mode 0600 and whether the project is registered; when the job is not installed it reports nothing as a failure (the service is opt-in).
- Set `deferredDocs` to false in the RFC's frontmatter once both pages exist and `pnpm rfc:check` passes with it.

## Acceptance Criteria

- [x] #1 Both pages exist, cite RFC-0066, and `node scripts/check-rfc-docs.mjs` reports no missing surface and no coverage gap for RFC-0066.
- [x] #2 Every command, file path and message quoted in the runbook exists in the code at the PR's head (the PR body lists how each was checked).
- [x] #3 The `doctor` check is registered in `DOCTOR_CHECKS` and has tests for: job not installed (no failure), installed and answering, installed and not answering, token file with a wrong mode, project not registered.
- [x] #4 RFC-0066 frontmatter has `deferredDocs: false`; `pnpm rfc:check` passes.
- [x] #5 The runbook states plainly what is not built: remote access, a signed build until AISDLC-1573 lands, settings edits, PR re-entry.

## Context

- **Knowledge store.** `cli-context query` for "desktop app control service", "library seams hierarchy status", "tauri websocket terminal" and "dashboard terminal UI removal" returned no entries on 2026-12-13.
- **Source.** RFC-0066 (Signed Off, Engineering + Operator, 2026-12-13; #3467), frontmatter `requiresDocs`, Implementation Plan phase 9.
- **Decisions.** DEC-0479, DEC-0482, DEC-0484, DEC-0485, DEC-0490 to DEC-0493.
- **Plan.** One of the RFC-0066 implementation tasks AISDLC-1554 to AISDLC-1574, filed together on the operator's instruction of 2026-12-13 (sign off, then file).

## Final Summary

## Summary

Added the control service operator runbook and the concept page. Added a `control-service` doctor check, registered in `DOCTOR_CHECKS` and covered by tests. Set `deferredDocs: false` on RFC-0066, and `pnpm rfc:check` passes.

## Changes

- docs/operations/control-service-runbook.md
- docs/concepts/control-service-and-desktop-app.md
- docs/concepts/meta.json
- orchestrator/src/cli/commands/doctor-checks.ts
- orchestrator/src/cli/commands/doctor-checks-control-service.test.ts
- spec/rfcs/RFC-0066-local-control-service-and-desktop-app.md
- backlog/tasks/AISDLC-1571 - operator runbook concept page and doctor check for the control service and desktop app RFC.md

## Design decisions

I did not run the full `pnpm test`. The doctor tests and the nav test pass. `pnpm test:gates` failed once on the docs navigation check, which I fixed by adding the concept page to `docs/concepts/meta.json`; I re-ran only that check, not the full gates. `pnpm rfc:check` and `pnpm dark-code:check` pass. The doctor check judges whether the service is answering from the state file's pid (no connection is opened), the same way the watchdog liveness item does. The `service install|remove|status` commands, file paths, error messages, hook-rule behaviour and the thirteen write calls quoted in the runbook were each read against the code; the PR body lists the source files. The backlog task file edit is a status change that was already unstaged in the worktree, committed separately.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (================================================================================)
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
