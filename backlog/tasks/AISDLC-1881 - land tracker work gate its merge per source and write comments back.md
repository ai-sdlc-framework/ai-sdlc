---
id: AISDLC-1881
title: 'feat(dispatch): land tracker work, gate its merge per source and write comments back'
status: To Do
assignee: []
created_date: '2026-12-28'
labels:
  - pipeline-cli
  - dispatch
  - tracker
  - rfc-0065
  - governance
priority: high
dependencies:
  - AISDLC-1880
assumes: [RFC-0065]
references:
  - spec/rfcs/RFC-0065-native-tracker-issue-execution.md
  - pipeline-cli/src/dispatch/retire-landed.ts
  - pipeline-cli/src/hierarchy/reconcile.ts
  - pipeline-cli/src/governance/merge-if-eligible.ts
  - pipeline-cli/src/cli/merge-if-eligible.ts
  - pipeline-cli/src/steps/10-finalize.ts
  - pipeline-cli/src/steps/11-push-and-pr.ts
  - pipeline-cli/src/steps/13-cleanup.ts
---

## Description

**Problem.** Landing means a backlog file moved to `backlog/completed/`, and the merge gate needs a backlog id, so tracker work can neither land on the board nor be handled by the gate.

## Fix

**Five-step review (requirements first).** 1. Requirement questioned: a check that needs no API call. 2. Deleted: tracker state changes by the agent. 3. Simplified: landed means the snapshot file is on `main`. 4. Accelerated: reuse the backlog kind of check. 5. Automated last: agent merge off by default.

- A tracker item has landed when `.ai-sdlc/work-items/<board-id>.md` is on `main`; the reconciler releases dependents and recognises its branch.
- The merge gate derives the work-item id from a tracker branch and adds tracker source kinds, all untrusted by default. With `agentMerge` on for that source (read from `main`) it also requires the trust gate passed and `governance.allowMerge`.
- Comments: one when the PR opens, one when it lands or fails. A failed write-back is logged, shown to the operator and never blocks. GitHub keeps `Closes #N`.

## Acceptance Criteria

- [ ] #1 Every tracker source kind is refused by the merge gate when the setting is absent (test).
- [ ] #2 A PR that changes the setting is not merged under its own change (test).
- [ ] #3 With the setting on, an item that did not pass the trust gate is refused (test).
- [ ] #4 Landing retires the item and releases its dependent; a failing comment call does not stop either (test).
- [ ] #5 `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.

## Context

- **Authority.** RFC-0065, OQ-1 to OQ-9 resolved by the operator on 2026-12-13 (DEC-0495 to DEC-0503); approved on 2026-12-28. Engineering, Operator and Security signed; Product review is pending (Alexander Kline) and the id form, adapter placement, write-back and issue form are provisional until then.
- **State on main (2026-12-28).** No tracker work-item code exists; `gh:<n>` is the only issue path, outside the board.
- **Control.** Switching `agentMerge` on loosens RFC-0048 OQ-2; DEC-0500 records that and Security signed. This task ships the default (never) and switches nothing on.
