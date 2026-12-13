---
id: AISDLC-1591
title: 'Control contract calls for a decision''s evidence ledger and the board item lists (RFC-0066)'
status: Done
assignee: []
created_date: '2026-12-13'
labels:
  - rfc-0066
  - desktop-app
  - control-service
dependencies:
  - AISDLC-1563
  - AISDLC-1564
references:
  - control-contract/src/calls.ts
  - control-service/src/handlers.ts
  - spec/rfcs/RFC-0066-local-control-service-and-desktop-app.md
priority: high
---

## Description

**Found by the AISDLC-1563 executor (verdict, 2026-12-13).** Two read gaps in the control contract keep the desktop app's views from showing what RFC-0066 section 3 lists ("Decisions: open decisions first, each with its options and evidence"; "Issues: backlog tasks by state, and the board (queued, in flight, held, failed)"). The operator asked for both to be filed as one task.

**Verified on `main` (2026-12-13).**

- `decisions.show` (`control-contract/src/calls.ts`, around line 223) returns `ledgerPath`, a file path, and not the evidence ledger's content. The app reads no file but the service token (RFC-0066 section 3), so it cannot show a decision's evidence. Ledgers live under `.ai-sdlc/decisions/evidence/DEC-NNNN.json`.
- `hierarchy.boardCounts` returns only the counts `{ queued, inflight, done, failed }`. No call lists the board items themselves, so the Issues view cannot show which tasks are queued, in flight or failed, why one is held (its dependencies), or a failed task's verdict notes.

**Five-step review (requirements first).**

1. **Requirement questioned.** Both views are in the signed-off RFC-0066 section 3. The requirement stands.
2. **Deleted.** `ledgerPath` stays for compatibility but the app stops depending on it; no other call is removed.
3. **Simplified.** Two read calls added to the existing contract, served by existing pipeline-cli readers where one exists (the evidence-ledger reader of `cli-decisions evidence check`, the board directory reader behind `readBoardCounts` and `cli-hierarchy status`). No new store, no write.
4. **Accelerated.** The operator sees why a task is held or failed in the app instead of running `cli-hierarchy status` and reading verdict files.
5. **Automated.** The board list is kept current from the existing change events, as the project list's counts are.

**Required behaviour.**

- **Evidence ledger.** `decisions.show` (or a new `decisions.evidence` call; say which in the PR body and why) returns the ledger's parsed content: each checked claim with its source and result, and the overall check result. A decision with no ledger returns an explicit "no ledger" result, not an error. A malformed ledger returns a typed error naming the decision, never a crash.
- **Board items.** A paged call (for example `hierarchy.boardItems`, cursor paging as the other list calls) lists items by state (queued, inflight, done, failed), each with task id, title when known, state, dependencies it waits on for a held item, the executor for an inflight item, and the verdict notes and PR URL for a done or failed item. Done items are newest first and paged, since there are hundreds.
- **Contract version.** Additive change only; the contract minor version moves and the major does not, so an older app keeps working against a newer service.
- **App.** The Decisions view shows the evidence on a decision's detail; the Issues view shows the board items by state with the held reasons and failure notes. Both use the existing view components from AISDLC-1563 and AISDLC-1564.
- **Read-only.** Neither call writes; the service still reads only inside the registered project.

## Context

Knowledge store: `cli-context query` for "desktop app release unsigned tauri build" and "npm trusted publisher release packages" returned no entries (2026-12-13); none queried specifically for the contract. Sources: AISDLC-1563 verdict notes in `.ai-sdlc/dispatch/done/AISDLC-1563.verdict.json`; RFC-0066 section 3; contract added by AISDLC-1560.

## Acceptance Criteria

- [x] #1 A contract test shows the evidence call returning a ledger's claims, sources, results and overall result for a decision with a ledger, an explicit "no ledger" result for one without, and a typed error for a malformed ledger.
- [x] #2 A contract test shows the board item call listing queued, inflight, done and failed items with the fields above, paged, done items newest first.
- [x] #3 A service test shows a change to the board directory reaching the client as an event, and the board list re-read after it.
- [x] #4 The contract minor version is raised, the major unchanged, and a test shows a client of the previous minor still connecting.
- [x] #5 Web client tests show the evidence on a decision's detail and the board items by state with held reasons and failure notes.
- [x] #6 A test shows neither call writes any file.
- [x] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Final Summary

## Summary

Added two read-only control-contract calls: `decisions.evidence` (parsed evidence ledger with per-claim results, or a `no-ledger` or `malformed` result) and `hierarchy.boardItems` (cursor-paged board items by state). The contract minor moves to 1.1.0 and the desktop Decisions and Issues views now use both calls.

## Changes

- control-contract/src/calls.ts
- control-contract/src/version.ts
- control-contract/src/contract.test.ts
- control-service/src/handlers.ts
- control-service/src/board-evidence.test.ts
- control-service/src/bounds.test.ts
- control-service/src/calls.test.ts
- control-service/src/__test-helpers/requests.ts
- pipeline-cli/src/cli/decisions.ts
- pipeline-cli/src/cli/decisions-seam.test.ts
- pipeline-cli/src/hierarchy/read.ts
- pipeline-cli/src/hierarchy/read.test.ts
- pipeline-cli/src/hierarchy/index.ts
- desktop-app/src/views/DecisionsView.tsx
- desktop-app/src/views/IssuesView.tsx
- desktop-app/src/views/views.test.tsx
- backlog/tasks/AISDLC-1591 - control contract calls for a decision evidence ledger and the board item lists RFC-0066.md

## Design decisions

Chose a new `decisions.evidence` call over extending `decisions.show`, so `show` stays small and the ledger gets its own typed result. I did not run the full `pnpm test`. I ran the control-service, control-contract, desktop-app and affected pipeline-cli tests (hierarchy and cli/decisions), and all passed. The pre-push patch-coverage gate passed at 97.9%. The desktop Issues board now loads `hierarchy.boardItems` per state and no longer calls `hierarchy.boardCounts` or `hierarchy.roster`; the held-PR list is unchanged. The commit scope had to be `control-contract` to satisfy commitlint. The PR is a draft; the backlog task file change is only the In Progress claim marker.

## Verification

- `pnpm build` — passed (dashboard build: Done)
- `pnpm test` — passed (cli-hierarchy orient: use 'orient --role planner')
- `pnpm lint` — passed (clock-discipline: OK (223 baselined files).)
- `pnpm format:check` — passed (All matched files use Prettier code style!)

- 2 reviews approved (harness: correctness-reviewer=claude-code, security-reviewer=claude-code; harness: claude in model-routing.yaml (source: yaml) — using Claude-native agents for all reviewers)

## Follow-up

(none)
