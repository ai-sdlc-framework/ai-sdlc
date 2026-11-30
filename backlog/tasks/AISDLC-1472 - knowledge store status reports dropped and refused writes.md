---
id: AISDLC-1472
title: "Knowledge store status() and cli-context status report dropped and refused writes"
status: In Progress
priority: medium
labels:
  - pipeline-cli
  - knowledge
  - feature
dependencies: []
references:
  - pipeline-cli/src/knowledge/knowledge-store.ts
  - pipeline-cli/src/knowledge/sync.ts
  - pipeline-cli/src/cli/context.ts
  - docs/operations/knowledge-store.md
---

## Description

Requested by the ai-sdlc-enterprise planner (enterprise operator ruling DEC-0051, 2026-11-29; enterprise RFC-0002 OQ-R5 requires a dropped write to be reported). The enterprise remote backend has three kinds of write that did not land: rejected; dropped (outbox items expired after maxAgeDays); refused (purged because the id was excised).

Confirmed on main:
- `KnowledgeStore.status?()` (`pipeline-cli/src/knowledge/knowledge-store.ts` ~193) returns only `{ queued, rejected, lastSyncAt?, lastError? }`.
- `knowledgeSyncStatus` (`pipeline-cli/src/knowledge/sync.ts` ~98-117) copies fields by name, and `StatusResult` (~32-43) has no other fields, so anything else a backend returns is lost.
- `cli-context status` (`pipeline-cli/src/cli/context.ts` ~224-240) prints the `StatusResult` as one JSON line (there is no text formatter for it).
- The session-start hook spawns sync detached with `stdio: 'ignore'` (`ai-sdlc-plugin/hooks/lib/knowledge-sync.js` ~106-108), so a backend's per-item stderr about dropped writes never reaches anyone; `status` is the only surface.

Interim on the enterprise side: its backend folds dropped into `rejected` (ENT-57) until these fields exist; refused is not folded.

Authority: extends the DEC-0444 status surface (AISDLC-1459) with two optional fields; no behaviour change for backends that omit them.

**Five-step review (requirements first).**
1. Question: the requirement is "every write that did not land is visible to the operator through `cli-context status`". Two categories are invisible today.
2. Delete: nothing.
3. Simplify: two optional numeric fields on `status?()` and `StatusResult`, passed through only when present. No new command, no change to the detached sync.
4. Accelerate: none.
5. Automate: tests below.

## Acceptance Criteria
- [ ] #1 `status?()` may return `dropped?: number` and `refused?: number` (documented in the interface comment: dropped = expired before reaching the remote; refused = purged because the id was excised).
- [ ] #2 `knowledgeSyncStatus` and `StatusResult` carry `dropped` and `refused` when the backend returns them, and omit them otherwise; vitest with a fake backend covers present, zero and absent.
- [ ] #3 `cli-context status` output includes the fields when present (JSON line); the command description names them.
- [ ] #4 `docs/operations/knowledge-store.md` documents both fields.
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
