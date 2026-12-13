---
id: AISDLC-1558
title: 'move the analytics modules that other code imports out of the terminal UI directory'
status: In Progress
assignee: []
created_date: '2026-12-13'
labels:
  - rfc-0066
  - phase-9
  - pipeline-cli
  - refactor
dependencies: []
references:
  - spec/rfcs/RFC-0066-local-control-service-and-desktop-app.md
  - pipeline-cli/src/judgment/failure-class.ts
  - pipeline-cli/src/decisions/notification.ts
  - pipeline-cli/src/cli/quality.ts
  - pipeline-cli/src/cli/quality-corpus.ts
  - pipeline-cli/src/orchestrator/loop.ts
priority: medium
---

## Description

RFC-0066 OQ-6 (DEC-0483) deletes the terminal UI "once its analytics modules that other code imports have been moved out of `pipeline-cli/src/tui/`". This task is that move. It deletes nothing.

Non-test importers outside `pipeline-cli/src/tui/` today (survey of `main`, 2026-12-13):

| Importer | Imports from `tui/` |
|---|---|
| `judgment/failure-class.ts` | `analytics/quality-classifier` |
| `decisions/notification.ts` | `analytics/jsonl-append`, `sources/types` |
| `cli/quality.ts` | `analytics/quality-monitoring-config`, `analytics/upstream-reporter` |
| `cli/quality-corpus.ts` | `analytics/quality-reader`, `analytics/quality-metrics`, `analytics/metrics` |
| `orchestrator/loop.ts` | `analytics/coverage-gap`, `analytics/quality-monitoring-config`, `analytics/quality-classifier` |

The evidence of DEC-0483 lists four importers; `cli/quality-corpus.ts` is the fifth. Re-run the search before moving anything and treat its result, not this table, as the list.

**Scope.** Move each imported module, and whatever it imports in turn from `tui/`, to a directory outside `tui/` (for example `pipeline-cli/src/quality/`), with its tests. The terminal UI then imports them from the new place. No behaviour changes and no module is rewritten. The backlog reader is moved by AISDLC-1557 and is not part of this task.

## Acceptance Criteria

- [ ] #1 After the change, a search for imports of `tui/` from non-test files outside `pipeline-cli/src/tui/` returns only what AISDLC-1557 covers (the backlog reader) or nothing; the PR body shows the command and its output.
- [ ] #2 A test (or a lint rule) fails when a file outside `pipeline-cli/src/tui/` imports from it, with the backlog reader as the one named exception until AISDLC-1557 lands.
- [ ] #3 Every moved module keeps its tests, moved with it, and they pass unchanged apart from import paths.
- [ ] #4 `pnpm dark-code:check` passes and `.ai-sdlc/dark-code-baseline.json` does not grow.
- [ ] #5 The terminal UI still builds and its tests pass.

## Context

- **Knowledge store.** `cli-context query` for "desktop app control service", "library seams hierarchy status", "tauri websocket terminal" and "dashboard terminal UI removal" returned no entries on 2026-12-13.
- **Source.** RFC-0066 (Signed Off, Engineering + Operator, 2026-12-13; #3467), OQ-6.
- **Decisions.** DEC-0483, confirmed by the operator in DEC-0493.
- **Plan.** One of the RFC-0066 implementation tasks AISDLC-1554 to AISDLC-1574, filed together on the operator's instruction of 2026-12-13 (sign off, then file).
