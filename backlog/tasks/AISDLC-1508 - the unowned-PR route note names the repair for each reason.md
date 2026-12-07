---
id: AISDLC-1508
title: "The reconciler's unowned-PR route note names the repair for each reason (no task id; draft with no manifest and no done verdict)"
status: In Progress
priority: medium
labels:
  - pipeline-cli
  - hierarchy
  - fix
dependencies: []
references:
  - pipeline-cli/src/hierarchy/reconcile.ts
  - docs/operations/cli-hierarchy.md
---

## Description

Reported by the arcana-website planner (friction report items 11 and 12). Two kinds of open PR are routed to the planner as `unowned` with no way forward named:
- A branch with no task id: `reconcile.ts:~2045-2050` sets `unownedReason` ("no source kind can land it"), `~304-305` turns it into a `route-to-planner` note.
- A draft task PR with no live manifest and no done verdict: `reconcile.ts:~2071-2093` reclaims only on a `done` success verdict or a signed failed verdict (AISDLC-1139); otherwise it routes once per head. `cli-dispatch write-manifest --task-id <id> --from-pr <n>` exists (`reconcile.ts:~637-639`) but the note does not name it.

`docs/operations/cli-hierarchy.md` (~3163) describes the route but offers no repair. The planner is left guessing, and the PR waits until a person intervenes.

**Five-step review (requirements first).**
1. Question: the requirement is that every routed PR carries the next action and who may take it. A new automatic adopt action is not required yet.
2. Delete: the bare "unowned: ..." note.
3. Simplify: per reason, append the sanctioned repair: for a draft with a task id, the exact `cli-dispatch write-manifest --task-id <id> --from-pr <n>` line (and which roles the command accepts today, read from its role guard, not assumed); for a branch with no task id, "file a task and push the work on a `<type>/<task-id>-...` branch, or the operator lands it by hand". Same text in the docs section.
4. Accelerate: none.
5. Automate: Vitest on the note text for both reasons.

## Context

No knowledge entries matched (`cli-context query "unowned PR route-to-planner"`). Related: AISDLC-1139 (draft reclaim on signed failed verdict).

## Acceptance Criteria
- [ ] #1 The route note for a draft task PR with no manifest and no done verdict names the exact `write-manifest --from-pr` command with the PR's task id and number, and which roles may run it.
- [ ] #2 The route note for a branch with no task id names the repair (file a task and re-branch, or an operator merge).
- [ ] #3 `docs/operations/cli-hierarchy.md` lists both reasons with their repairs.
- [ ] #4 No role guard is loosened; if the planner cannot run `write-manifest` today, the note says so rather than suggesting it.
- [ ] #5 Vitest covers both notes; `pnpm build && pnpm test && pnpm lint && pnpm format:check` pass.
