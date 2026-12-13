---
id: AISDLC-1591
title: 'Control contract calls for a decision''s evidence ledger and the board item lists (RFC-0066)'
status: In Progress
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

- [ ] #1 A contract test shows the evidence call returning a ledger's claims, sources, results and overall result for a decision with a ledger, an explicit "no ledger" result for one without, and a typed error for a malformed ledger.
- [ ] #2 A contract test shows the board item call listing queued, inflight, done and failed items with the fields above, paged, done items newest first.
- [ ] #3 A service test shows a change to the board directory reaching the client as an event, and the board list re-read after it.
- [ ] #4 The contract minor version is raised, the major unchanged, and a test shows a client of the previous minor still connecting.
- [ ] #5 Web client tests show the evidence on a decision's detail and the board items by state with held reasons and failure notes.
- [ ] #6 A test shows neither call writes any file.
- [ ] #7 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
